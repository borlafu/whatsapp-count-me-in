import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Scheduler } from '../Scheduler.js';
import { EventService } from '../EventService.js';
import { DatabaseManager } from '../Database.js';
import { pinToday } from './clock.js';

describe('Scheduler', () => {
  let db: DatabaseManager;
  let eventService: EventService;
  let sendMessage: ReturnType<typeof vi.fn<ConstructorParameters<typeof Scheduler>[2]>>;
  let scheduler: Scheduler;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';

  beforeEach(() => {
    db = new DatabaseManager(':memory:');
    eventService = new EventService(db);
    sendMessage = vi.fn().mockResolvedValue(undefined);
  });

  function createScheduler(nowMs: number) {
    scheduler = new Scheduler(
      db,
      eventService,
      sendMessage,
      (cid) => db.getLocale(cid),
      () => nowMs,
    );
    return scheduler;
  }

  describe('auto-conclude', () => {
    it('should conclude an event whose scheduled time has passed', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      db.createEvent(chatId, 'Past Event', 10, true, adminId, eventAt, 'UTC');

      // "now" is after the event time
      const nowMs = Date.parse('2026-04-15T18:01:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('Past Event')
      );
      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('concluded')
      );
      expect(db.getActiveEvent(chatId)).toBeUndefined();
    });

    it('should not cancel an event that is still in the future', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      db.createEvent(chatId, 'Future Event', 10, true, adminId, eventAt, 'UTC');

      const nowMs = Date.parse('2026-04-15T10:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
      expect(db.getActiveEvent(chatId)).toBeDefined();
    });
  });

  describe('close-and-group size', () => {
    it("draws teams of the chat's group size", () => {
      db.createEvent(chatId, 'Group Event', 10, true, adminId, '2026-04-15T18:00:00.000Z', 'UTC');
      db.setAutoGroupOffsetMin(chatId, 60);
      db.setGroupSize(chatId, 3);
      const event = db.getActiveEvent(chatId)!;
      for (let i = 1; i <= 6; i++) db.addParticipant(event.id, `u${i}@s.whatsapp.net`, `User ${i}`, 'joined');

      const s = createScheduler(Date.parse('2026-04-15T17:30:00.000Z'));
      s.start();
      s.stop();

      const text = sendMessage.mock.calls.map(c => c[1] as string).find(m => m.includes('Group 1'))!;
      expect(text).toContain('(of 3)');
      expect(text).toContain('Group 2');
      expect(text).not.toContain('Group 3');
    });
  });

  describe('close-and-group trigger', () => {
    it('should trigger groups when within the offset window', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      // close-and-group 1h before event = triggers at 17:00
      db.createEvent(chatId, 'Group Event', 10, true, adminId, eventAt, 'UTC');
      db.setAutoGroupOffsetMin(chatId, 60);

      // Add participants so groups can form
      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, 'u1@s.whatsapp.net', 'User 1', 'joined');
      db.addParticipant(event.id, 'u2@s.whatsapp.net', 'User 2', 'joined');
      db.addParticipant(event.id, 'u3@s.whatsapp.net', 'User 3', 'joined');
      db.addParticipant(event.id, 'u4@s.whatsapp.net', 'User 4', 'joined');

      // "now" is 30min before event (within the 1h window)
      const nowMs = Date.parse('2026-04-15T17:30:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('closed')
      );
      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('Group 1')
      );

      // groups_triggered flag should be set
      const updatedEvent = db.getActiveEvent(chatId)!;
      expect(updatedEvent.groups_triggered).toBe(1);
    });

    it('uses the chat setting, including for an event created before it was set', () => {
      db.createEvent(chatId, 'Group Event', 10, true, adminId, '2026-04-15T18:00:00.000Z', 'UTC');
      const event = db.getActiveEvent(chatId)!;
      for (let i = 1; i <= 4; i++) db.addParticipant(event.id, `u${i}@s.whatsapp.net`, `User ${i}`, 'joined');
      db.setAutoGroupOffsetMin(chatId, 60);

      const s = createScheduler(Date.parse('2026-04-15T17:30:00.000Z'));
      s.start();
      s.stop();

      expect(sendMessage).toHaveBeenCalledWith(chatId, expect.stringContaining('Group 1'));
      expect(db.getActiveEvent(chatId)!.groups_triggered).toBe(1);
    });

    it('does nothing when the chat setting is off', () => {
      db.createEvent(chatId, 'Group Event', 10, true, adminId, '2026-04-15T18:00:00.000Z', 'UTC');
      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, 'u1@s.whatsapp.net', 'User 1', 'joined');
      db.setAutoGroupOffsetMin(chatId, 60);
      db.setAutoGroupOffsetMin(chatId, null);

      const s = createScheduler(Date.parse('2026-04-15T17:30:00.000Z'));
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
      expect(db.getActiveEvent(chatId)!.groups_triggered).toBe(0);
    });

    it('should not trigger groups when outside the offset window', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      db.createEvent(chatId, 'Group Event', 10, true, adminId, eventAt, 'UTC');
      db.setAutoGroupOffsetMin(chatId, 60);

      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, 'u1@s.whatsapp.net', 'User 1', 'joined');
      db.addParticipant(event.id, 'u2@s.whatsapp.net', 'User 2', 'joined');

      // "now" is 2h before event (outside the 1h window)
      const nowMs = Date.parse('2026-04-15T16:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should not trigger groups twice (groups_triggered flag)', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      db.createEvent(chatId, 'Group Event', 10, true, adminId, eventAt, 'UTC');
      db.setAutoGroupOffsetMin(chatId, 60);

      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, 'u1@s.whatsapp.net', 'User 1', 'joined');
      db.addParticipant(event.id, 'u2@s.whatsapp.net', 'User 2', 'joined');

      const nowMs = Date.parse('2026-04-15T17:30:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      sendMessage.mockClear();

      // Tick again at the same time — should NOT trigger again
      const s2 = createScheduler(nowMs);
      s2.start();
      s2.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should block joins after groups are triggered', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      db.createEvent(chatId, 'Group Event', 10, true, adminId, eventAt, 'UTC');
      db.setAutoGroupOffsetMin(chatId, 60);

      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, 'u1@s.whatsapp.net', 'User 1', 'joined');
      db.addParticipant(event.id, 'u2@s.whatsapp.net', 'User 2', 'joined');

      // Trigger close-and-group
      const nowMs = Date.parse('2026-04-15T17:30:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      // Now try to join — should be blocked
      const joinResult = eventService.joinEvent(chatId, 'u3@s.whatsapp.net', 'User 3');
      expect(joinResult.success).toBe(false);
      expect(joinResult.messageKey).toBe('registrationsClosed');

      // Same for invites
      const inviteResult = eventService.inviteGuest(chatId, 'u1@s.whatsapp.net', 'User 1', 'Guest');
      expect(inviteResult.success).toBe(false);
      expect(inviteResult.messageKey).toBe('registrationsClosed');
    });
  });

  describe('daily reminders', () => {
    it('should send a reminder at 09:00 UTC', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Reminder Event', 10, true, adminId, eventAt, 'UTC');

      // "now" is 09:00 UTC on April 15
      const nowMs = Date.parse('2026-04-15T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('Reminder'),
        undefined,
        [
          { id: `cmi:join:${db.getActiveEvent(chatId)!.id}`, text: "✅ I'm in" },
          { id: `cmi:menu:${db.getActiveEvent(chatId)!.id}`, text: "⚙️ My options" },
        ],
        'Use !join to sign up.',
      );
      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('Reminder Event'),
        undefined,
        [
          { id: `cmi:join:${db.getActiveEvent(chatId)!.id}`, text: "✅ I'm in" },
          { id: `cmi:menu:${db.getActiveEvent(chatId)!.id}`, text: "⚙️ My options" },
        ],
        'Use !join to sign up.',
      );
    });

    it('should send a reminder at 09:01 UTC (within window)', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Reminder Event', 10, true, adminId, eventAt, 'UTC');

      // "now" is 09:01 UTC — should still trigger
      const nowMs = Date.parse('2026-04-15T09:01:30.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('Reminder'),
        undefined,
        [
          { id: `cmi:join:${db.getActiveEvent(chatId)!.id}`, text: "✅ I'm in" },
          { id: `cmi:menu:${db.getActiveEvent(chatId)!.id}`, text: "⚙️ My options" },
        ],
        'Use !join to sign up.',
      );
    });

    it('should not send a reminder outside the 09:00 window', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Reminder Event', 10, true, adminId, eventAt, 'UTC');

      const nowMs = Date.parse('2026-04-15T10:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should not send duplicate reminders on the same day', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Reminder Event', 10, true, adminId, eventAt, 'UTC');

      // First tick at 09:00
      const nowMs = Date.parse('2026-04-15T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).toHaveBeenCalledTimes(1);
      sendMessage.mockClear();

      // Second tick at 09:01 same day — should NOT send again
      const nowMs2 = Date.parse('2026-04-15T09:01:00.000Z');
      const s2 = createScheduler(nowMs2);
      s2.start();
      s2.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should send reminders on different days', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Reminder Event', 10, true, adminId, eventAt, 'UTC');

      // Day 1
      const s1 = createScheduler(Date.parse('2026-04-15T09:00:00.000Z'));
      s1.start();
      s1.stop();

      expect(sendMessage).toHaveBeenCalledTimes(1);
      sendMessage.mockClear();

      // Day 2
      const s2 = createScheduler(Date.parse('2026-04-16T09:00:00.000Z'));
      s2.start();
      s2.stop();

      expect(sendMessage).toHaveBeenCalledTimes(1);
    });

    it('should not send reminders when disabled', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Reminder Event', 10, true, adminId, eventAt, 'UTC');
      db.setRemindersEnabled(chatId, false);

      const nowMs = Date.parse('2026-04-15T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should not send a reminder on the same UTC day as the event', () => {
      const eventAt = '2026-04-15T18:00:00.000Z';
      db.createEvent(chatId, 'Same Day Event', 10, true, adminId, eventAt, 'UTC');

      // "now" is 09:00 UTC on the event day
      const nowMs = Date.parse('2026-04-15T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should not send a reminder after the draw has taken place', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Drawn Event', 10, true, adminId, eventAt, 'UTC');
      db.setAutoGroupOffsetMin(chatId, 60);

      // Simulate draw already done
      const event = db.getActiveEvent(chatId)!;
      db.setGroupsTriggered(event.id);

      const nowMs = Date.parse('2026-04-16T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('should include available slots and countdown in reminder', () => {
      const eventAt = '2026-04-20T18:00:00.000Z';
      db.createEvent(chatId, 'Slots Event', 5, true, adminId, eventAt, 'UTC');

      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, 'u1@s.whatsapp.net', 'User 1', 'joined');
      db.addParticipant(event.id, 'u2@s.whatsapp.net', 'User 2', 'joined');

      const nowMs = Date.parse('2026-04-15T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      // 3 available out of 5
      expect(sendMessage).toHaveBeenCalledWith(
        chatId,
        expect.stringContaining('3/5'),
        undefined,
        expect.anything(),
        'Use !join to sign up.',
      );
      expect(sendMessage.mock.calls[0]![1]).toContain('Participants:*\n1. User 1 \n2. User 2');
    });

    it('lists the waitlist too, and mentions whoever has no known name', () => {
      db.createEvent(chatId, 'Padel', 1, true, adminId, '2026-04-20T18:00:00.000Z', 'UTC');
      const event = db.getActiveEvent(chatId)!;
      db.addParticipant(event.id, '34600000001@s.whatsapp.net', '34600000001', 'joined');
      db.addParticipant(event.id, 'u2@s.whatsapp.net', 'User 2', 'waitlisted');

      createScheduler(Date.parse('2026-04-15T09:00:00.000Z')).start();
      scheduler.stop();

      const [, text, mentions] = sendMessage.mock.calls[0]!;
      expect(text).toContain('1. @34600000001');
      expect(text).toContain('Waitlist:*\n1. User 2');
      expect(mentions).toEqual(['34600000001@s.whatsapp.net']);
    });
  });

  describe('festive dates', () => {
    const reminderOn = (day: string) => {
      db.createEvent(chatId, 'Padel', 4, true, adminId, '2027-01-04T18:00:00.000Z', 'UTC');
      const s = createScheduler(Date.parse(`${day}T09:00:00.000Z`));
      s.start();
      s.stop();
      return sendMessage.mock.calls[0]![1] as string;
    };

    it('ends the reminder with a greeting on a festive date', () => {
      expect(reminderOn('2027-01-01')).toMatch(/\n\n🥂 Happy New Year!.*$/);
    });

    it('adds nothing on an ordinary day', () => {
      expect(reminderOn('2027-01-02')).not.toContain('Happy');
    });
  });

  describe('events without scheduling', () => {
    it('should ignore events without event_at', () => {
      eventService.createEvent(chatId, 'No Date Event', 10, adminId);

      const nowMs = Date.parse('2026-04-15T09:00:00.000Z');
      const s = createScheduler(nowMs);
      s.start();
      s.stop();

      expect(sendMessage).not.toHaveBeenCalled();
    });
  });
});

describe('Scheduler auto-conclude targets the right event', () => {
  let db: DatabaseManager;
  let eventService: EventService;
  let sendMessage: ReturnType<typeof vi.fn<(chatId: string, text: string) => Promise<void>>>;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';

  beforeEach(() => {
    db = new DatabaseManager(':memory:');
    eventService = new EventService(db);
    sendMessage = vi.fn().mockResolvedValue(undefined);
  });

  function runTick(nowMs: number) {
    const scheduler = new Scheduler(db, eventService, sendMessage, (cid) => db.getLocale(cid), () => nowMs);
    scheduler.start();
    scheduler.stop();
  }

  /** Reads an event row directly, bypassing the active-only accessors. */
  function statusOf(eventId: number): string {
    return ((db as any).db.prepare('SELECT status FROM events WHERE id = ?').get(eventId) as { status: string }).status;
  }

  /**
   * Forces a distinct creation timestamp. created_at only has second
   * resolution, so events made in the same tick tie and getActiveEvent's
   * ORDER BY created_at DESC falls back to insertion order, which happens to
   * hide the bug under test.
   */
  function setCreatedAt(eventId: number, createdAt: string) {
    (db as any).db.prepare('UPDATE events SET created_at = ? WHERE id = ?').run(createdAt, eventId);
  }

  it('concludes the expired event, not merely the newest active one in the chat', () => {
    // Two active events in one chat: the older has passed, the newer has not.
    // createEvent on the service refuses a second active event, so insert directly.
    const expiredId = Number(db.createEvent(chatId, 'Expired', 10, true, adminId, '2026-04-15T18:00:00.000Z', 'UTC'));
    const upcomingId = Number(db.createEvent(chatId, 'Upcoming', 10, true, adminId, '2026-05-20T18:00:00.000Z', 'UTC'));
    setCreatedAt(expiredId, '2026-04-01 10:00:00');
    setCreatedAt(upcomingId, '2026-04-02 10:00:00');

    runTick(Date.parse('2026-04-15T18:01:00.000Z'));

    expect(statusOf(expiredId)).toBe('concluded');
    expect(statusOf(upcomingId)).toBe('active');
  });

  it('names the event it actually concluded', () => {
    const expiredId = Number(db.createEvent(chatId, 'Expired', 10, true, adminId, '2026-04-15T18:00:00.000Z', 'UTC'));
    const upcomingId = Number(db.createEvent(chatId, 'Upcoming', 10, true, adminId, '2026-05-20T18:00:00.000Z', 'UTC'));
    setCreatedAt(expiredId, '2026-04-01 10:00:00');
    setCreatedAt(upcomingId, '2026-04-02 10:00:00');

    runTick(Date.parse('2026-04-15T18:01:00.000Z'));

    const text = sendMessage.mock.calls[0]![1];
    expect(text).toContain('Expired');
    expect(text).not.toContain('Upcoming');
  });

  it('does not write a history row for an event that is still upcoming', () => {
    const userId = 'user@s.whatsapp.net';
    const expiredId = Number(db.createEvent(chatId, 'Expired', 10, true, adminId, '2026-04-15T18:00:00.000Z', 'UTC'));
    const upcomingId = Number(db.createEvent(chatId, 'Upcoming', 10, true, adminId, '2026-05-20T18:00:00.000Z', 'UTC'));
    setCreatedAt(expiredId, '2026-04-01 10:00:00');
    setCreatedAt(upcomingId, '2026-04-02 10:00:00');
    db.addParticipant(expiredId, userId, 'User', 'joined');
    db.addParticipant(upcomingId, userId, 'User', 'joined');

    runTick(Date.parse('2026-04-15T18:01:00.000Z'));

    // Only the expired event belongs in history; a future event_at there would
    // yield a negative absence gap and skew streaks.
    const rows = db.getParticipationHistory(chatId, userId);
    expect(rows.map(r => r.occurred_at)).toEqual(['2026-04-15T18:00:00.000Z']);
  });
});

const AR_EVENT_AT = '2026-01-12T18:00:00.000Z';
const AR_JUST_AFTER = Date.parse('2026-01-12T18:01:00.000Z');
const AR_ADMIN = 'admin@s.whatsapp.net';

describe('Scheduler auto-repeat', () => {
  pinToday();

  const chatId = '12345@g.us';
  const admin = AR_ADMIN;

  let db: DatabaseManager;
  let service: EventService;
  let sendMessage: ReturnType<typeof vi.fn<(chatId: string, text: string, mentions?: string[]) => Promise<void>>>;

  beforeEach(() => {
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    sendMessage = vi.fn().mockResolvedValue(undefined);
  });

  function tickAt(nowMs: number) {
    const scheduler = new Scheduler(db, service, sendMessage, cid => db.getLocale(cid), () => nowMs);
    scheduler.start();
    scheduler.stop();
  }

  const sentTexts = () => sendMessage.mock.calls.map(call => call[1]);

  it('creates the next event when a timed event ends', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(AR_JUST_AFTER);

    const next = db.getActiveEvent(chatId)!;
    expect(next.title).toBe('Padel');
    expect(next.slots).toBe(8);
    expect(next.event_at).toBe('2026-01-19T18:00:00.000Z');
    expect(next.created_by).toBe(admin);
  });

  it('announces the conclusion first, then the new event', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(AR_JUST_AFTER);

    const texts = sentTexts();
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain('concluded');
    expect(texts[1]).toContain('Padel');
    expect(sendMessage.mock.calls[1]![4]).toBe('Use !join to sign up.');
    expect(texts[1]).toMatch(/repeat/i);
  });

  it('announces in the language of the chat', () => {
    db.setLocale(chatId, 'es');
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(AR_JUST_AFTER);

    expect(sendMessage.mock.calls[1]![4]).toBe('Usa !unirse para apuntarte.');
  });

  it('honours a longer period', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 14);

    tickAt(AR_JUST_AFTER);

    expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-01-26T18:00:00.000Z');
  });

  it('does nothing extra when auto-repeat is off', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');

    tickAt(AR_JUST_AFTER);

    expect(db.getActiveEvent(chatId)).toBeUndefined();
    expect(sentTexts()).toHaveLength(1);
  });

  it('skips past dates after the bot was offline for several periods', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, '2025-12-01T18:00:00.000Z', 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(Date.now());

    const next = db.getActiveEvent(chatId)!;
    expect(Date.parse(next.event_at!)).toBeGreaterThan(Date.now());
    expect(next.event_at).toBe('2026-01-05T18:00:00.000Z');
  });

  it('does not repeat an event that was cancelled', () => {
    const id = db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);
    db.cancelEvent(id);

    tickAt(AR_JUST_AFTER);

    expect(db.getActiveEvent(chatId)).toBeUndefined();
  });

  it('does not repeat an untimed event', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin);
    db.setAutoRepeatDays(chatId, 7);

    tickAt(AR_JUST_AFTER);

    expect(db.getActiveEvent(chatId)?.title).toBe('Padel');
    expect(db.getActiveEvent(chatId)?.event_at).toBeNull();
  });

  it('creates one next event, however often the scheduler ticks', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(AR_JUST_AFTER);
    tickAt(AR_JUST_AFTER + 60_000);
    tickAt(AR_JUST_AFTER + 120_000);

    expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-01-19T18:00:00.000Z');
    expect(db.getLastEvent(chatId)?.id).toBe(db.getActiveEvent(chatId)?.id);
  });
  it('computes the next date from the scheduler clock, not the wall clock', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    // The scheduler runs seven weeks late while Date.now() is still 2026-01-01.
    tickAt(Date.parse('2026-03-02T17:00:00.000Z'));

    expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-03-02T18:00:00.000Z');
  });

  it('announces the next event in weeks, not days', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(AR_JUST_AFTER);

    expect(sentTexts()[1]).toContain('1 week');
  });

  it('keeps ticking the other chats when one repeat throws', () => {
    const other = '999@g.us';
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.createEvent(other, 'Chess', 4, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(service, 'repeatEvent').mockImplementationOnce(() => { throw new RangeError('Invalid time value'); });

    expect(() => tickAt(AR_JUST_AFTER)).not.toThrow();

    expect(sentTexts().some(text => text.includes('Chess') && text.includes('concluded'))).toBe(true);
    expect(console.error).toHaveBeenCalled();
  });

  it('logs when the next event cannot be created', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, AR_EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(service, 'repeatEvent').mockReturnValueOnce({ success: false, messageKey: 'activeEventExists' });

    tickAt(AR_JUST_AFTER);

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Auto-repeat'));
  });
});

describe('Scheduler automatic draw delivery', () => {
  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';
  const EVENT_AT = '2026-04-15T18:00:00.000Z';
  const DRAW_AT = Date.parse('2026-04-15T17:30:00.000Z');
  const MINUTE = 60_000;

  let db: DatabaseManager;
  let service: EventService;
  let sendMessage: ReturnType<typeof vi.fn<(chatId: string, text: string) => Promise<void>>>;
  let eventId: number;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    sendMessage = vi.fn().mockResolvedValue(undefined);
    eventId = seedEvent(db);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Eight players, so a second random draw matching the first by chance is unlikely. */
  function seedEvent(target: DatabaseManager): number {
    const id = Number(target.createEvent(chatId, 'Padel', 8, true, adminId, EVENT_AT, 'UTC'));
    target.setAutoGroupOffsetMin(chatId, 60);
    for (let i = 1; i <= 8; i++) target.addParticipant(id, `u${i}@s.whatsapp.net`, `User ${i}`, 'joined');
    return id;
  }

  /** One tick of a fresh scheduler, as after a reconnect, with its sends settled. */
  async function tickAt(nowMs: number) {
    const scheduler = new Scheduler(db, service, sendMessage, cid => db.getLocale(cid), () => nowMs);
    scheduler.start();
    scheduler.stop();
    await new Promise(resolve => setImmediate(resolve));
  }

  const sentTexts = () => sendMessage.mock.calls.map(call => call[1]);

  it('sends the same teams again after a failed send, then stops', async () => {
    sendMessage.mockRejectedValueOnce(new Error('Connection Closed'));

    await tickAt(DRAW_AT);
    await tickAt(DRAW_AT + MINUTE);
    await tickAt(DRAW_AT + 2 * MINUTE);

    expect(sentTexts()).toHaveLength(2);
    expect(sentTexts()[0]).toContain('Group 1');
    expect(sentTexts()[1]).toBe(sentTexts()[0]);
  });

  it('keeps sign-ups closed while the teams wait to be sent', async () => {
    sendMessage.mockRejectedValueOnce(new Error('Connection Closed'));

    await tickAt(DRAW_AT);

    expect(service.joinEvent(chatId, 'late@s.whatsapp.net', 'Late').messageKey).toBe('registrationsClosed');
  });

  it('sends the same teams after a restart', async () => {
    const dbPath = path.join(process.cwd(), 'test-pending-draw.db');
    fs.rmSync(dbPath, { force: true });
    try {
      db = new DatabaseManager(dbPath);
      service = new EventService(db);
      seedEvent(db);
      sendMessage.mockRejectedValueOnce(new Error('Connection Closed'));
      await tickAt(DRAW_AT);
      db.close();

      db = new DatabaseManager(dbPath);
      service = new EventService(db);
      await tickAt(DRAW_AT + MINUTE);
      await tickAt(DRAW_AT + 2 * MINUTE);

      expect(sentTexts()).toHaveLength(2);
      expect(sentTexts()[1]).toBe(sentTexts()[0]);
    } finally {
      db.close();
      fs.rmSync(dbPath, { force: true });
    }
  });

  it('does not send twice when a send takes longer than a tick', async () => {
    vi.useFakeTimers();
    let finishSend = () => {};
    sendMessage.mockReturnValueOnce(new Promise<void>(resolve => { finishSend = resolve; }));
    const scheduler = new Scheduler(db, service, sendMessage, cid => db.getLocale(cid), () => DRAW_AT);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(sendMessage).toHaveBeenCalledTimes(1);

    finishSend();
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    scheduler.stop();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('gives up once the event has started', async () => {
    sendMessage.mockRejectedValueOnce(new Error('Connection Closed'));

    await tickAt(DRAW_AT);
    await tickAt(Date.parse(EVENT_AT) + MINUTE);
    await tickAt(Date.parse(EVENT_AT) + 2 * MINUTE);

    expect(sentTexts()).toHaveLength(2);
    expect(sentTexts()[1]).toContain('concluded');
  });

  it('drops the unsent teams when the event is rescheduled', async () => {
    sendMessage.mockRejectedValueOnce(new Error('Connection Closed'));

    await tickAt(DRAW_AT);
    db.updateEventSchedule(eventId, '2026-04-16T18:00:00.000Z', 'UTC');
    await tickAt(DRAW_AT + MINUTE);

    expect(sentTexts()).toHaveLength(1);
    expect(db.getActiveEvent(chatId)!.groups_triggered).toBe(0);
  });
});
