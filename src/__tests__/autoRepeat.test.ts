import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Scheduler } from '../Scheduler.js';
import { EventService } from '../EventService.js';
import { DatabaseManager } from '../Database.js';
import { pinToday } from './clock.js';

const chatId = '12345@g.us';
const admin = 'admin@s.whatsapp.net';
const EVENT_AT = '2026-01-12T18:00:00.000Z';
const JUST_AFTER = Date.parse('2026-01-12T18:01:00.000Z');

describe('auto-repeat setting', () => {
  let db: DatabaseManager;

  beforeEach(() => {
    db = new DatabaseManager(':memory:');
  });

  it('is off by default', () => {
    expect(db.getAutoRepeatDays(chatId)).toBeNull();
  });

  it('stores and clears the period', () => {
    db.setAutoRepeatDays(chatId, 7);
    expect(db.getAutoRepeatDays(chatId)).toBe(7);

    db.setAutoRepeatDays(chatId, null);
    expect(db.getAutoRepeatDays(chatId)).toBeNull();
  });

  it('leaves the language and reminders of the chat alone', () => {
    db.setLocale(chatId, 'es');
    db.setRemindersEnabled(chatId, false);

    db.setAutoRepeatDays(chatId, 14);

    expect(db.getLocale(chatId)).toBe('es');
    expect(db.getRemindersEnabled(chatId)).toBe(false);
  });

  it('is kept per chat', () => {
    db.setAutoRepeatDays(chatId, 7);
    expect(db.getAutoRepeatDays('other@g.us')).toBeNull();
  });
});

describe('Scheduler auto-repeat', () => {
  pinToday();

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
    db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC', 60);
    db.setAutoRepeatDays(chatId, 7);

    tickAt(JUST_AFTER);

    const next = db.getActiveEvent(chatId)!;
    expect(next.title).toBe('Padel');
    expect(next.slots).toBe(8);
    expect(next.event_at).toBe('2026-01-19T18:00:00.000Z');
    expect(next.close_and_group_offset_min).toBe(60);
    expect(next.created_by).toBe(admin);
  });

  it('announces the conclusion first, then the new event', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(JUST_AFTER);

    const texts = sentTexts();
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain('concluded');
    expect(texts[1]).toContain('Padel');
    expect(texts[1]).toContain('Use !join');
    expect(texts[1]).toMatch(/repeat/i);
  });

  it('announces in the language of the chat', () => {
    db.setLocale(chatId, 'es');
    db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(JUST_AFTER);

    expect(sentTexts()[1]).toContain('Usa !unirse');
  });

  it('honours a longer period', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 14);

    tickAt(JUST_AFTER);

    expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-01-26T18:00:00.000Z');
  });

  it('does nothing extra when auto-repeat is off', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC');

    tickAt(JUST_AFTER);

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
    const id = db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);
    db.cancelEvent(id);

    tickAt(JUST_AFTER);

    expect(db.getActiveEvent(chatId)).toBeUndefined();
  });

  it('does not repeat an untimed event', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin);
    db.setAutoRepeatDays(chatId, 7);

    tickAt(JUST_AFTER);

    expect(db.getActiveEvent(chatId)?.title).toBe('Padel');
    expect(db.getActiveEvent(chatId)?.event_at).toBeNull();
  });

  it('creates one next event, however often the scheduler ticks', () => {
    db.createEvent(chatId, 'Padel', 8, true, admin, EVENT_AT, 'UTC');
    db.setAutoRepeatDays(chatId, 7);

    tickAt(JUST_AFTER);
    tickAt(JUST_AFTER + 60_000);
    tickAt(JUST_AFTER + 120_000);

    expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-01-19T18:00:00.000Z');
    expect(db.getLastEvent(chatId)?.id).toBe(db.getActiveEvent(chatId)?.id);
  });
});
