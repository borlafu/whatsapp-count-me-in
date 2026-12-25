import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { Scheduler, DEFAULT_PROMOTION_TTL_MS } from '../Scheduler.js';
import { EventService } from '../EventService.js';
import { DatabaseManager } from '../Database.js';

const HOUR_MS = 3_600_000;
const TTL_MS = DEFAULT_PROMOTION_TTL_MS;

const chatId = '12345@g.us';
const admin = 'admin@s.whatsapp.net';
const alice = 'alice@s.whatsapp.net';
const bob = 'bob@s.whatsapp.net';
const carol = 'carol@s.whatsapp.net';

describe('waitlist promotion timeout', () => {
  it('defaults to 8 hours', () => {
    expect(DEFAULT_PROMOTION_TTL_MS).toBe(8 * HOUR_MS);
  });

  let db: DatabaseManager;
  let service: EventService;
  let sendMessage: ReturnType<typeof vi.fn<ConstructorParameters<typeof Scheduler>[2]>>;

  beforeEach(() => {
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    sendMessage = vi.fn().mockResolvedValue(undefined);
  });

  /** One slot held by alice, bob and carol queued; alice leaves so bob is offered the slot. */
  function offerSlotToBob(): number | bigint {
    service.createEvent(chatId, 'Padel', 1, admin);
    service.joinEvent(chatId, alice, 'Alice');
    service.joinEvent(chatId, bob, 'Bob');
    service.joinEvent(chatId, carol, 'Carol');
    service.leaveEvent(chatId, alice);
    const event = db.getActiveEvent(chatId)!;
    expect(db.getParticipant(event.id, bob)?.status).toBe('pending_promotion');
    return event.id;
  }

  function runScheduler(offsetMs: number, ttlMs: number = TTL_MS) {
    const scheduler = new Scheduler(
      db,
      service,
      sendMessage,
      cid => db.getLocale(cid),
      () => Date.now() + offsetMs,
      ttlMs,
    );
    scheduler.start();
    scheduler.stop();
  }

  /** undefined means no live row: the person withdrew or was expired. */
  const statusOf = (eventId: number | bigint, userId: string) => db.getParticipant(eventId, userId)?.status;

  it('passes an unconfirmed slot to the next waitlisted person and announces it', () => {
    const eventId = offerSlotToBob();

    runScheduler(TTL_MS + HOUR_MS);

    expect(statusOf(eventId, bob)).toBeUndefined(); // withdrawn rows are hidden
    expect(statusOf(eventId, carol)).toBe('pending_promotion');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [targetChat, text, mentions, buttons] = sendMessage.mock.calls[0]!;
    expect(buttons?.map(b => b.id)).toEqual([`cmi:confirm:${eventId}`, `cmi:decline:${eventId}`]);
    expect(targetChat).toBe(chatId);
    expect(text).toContain('@bob');
    expect(text).toContain('@carol');
    expect(mentions).toEqual([bob, carol]);
  });

  it('gives the new person a full timeout of their own', () => {
    const eventId = offerSlotToBob();
    runScheduler(TTL_MS + HOUR_MS);
    sendMessage.mockClear();

    runScheduler(TTL_MS + 2 * HOUR_MS);

    expect(statusOf(eventId, carol)).toBe('pending_promotion');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('releases the slot when nobody is left on the waitlist', () => {
    service.createEvent(chatId, 'Padel', 1, admin);
    service.joinEvent(chatId, alice, 'Alice');
    service.joinEvent(chatId, bob, 'Bob');
    service.leaveEvent(chatId, alice);
    const eventId = db.getActiveEvent(chatId)!.id;

    runScheduler(TTL_MS + HOUR_MS);

    expect(statusOf(eventId, bob)).toBeUndefined(); // withdrawn rows are hidden
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]![2]).toEqual([bob]);
    expect(sendMessage.mock.calls[0]![3]).toBeUndefined();
    // The freed slot is open to a plain !join again.
    expect(service.joinEvent(chatId, carol, 'Carol').messageKey).toBe('joined');
  });

  it('leaves a promotion alone until the timeout has passed', () => {
    const eventId = offerSlotToBob();

    runScheduler(TTL_MS - HOUR_MS);

    expect(statusOf(eventId, bob)).toBe('pending_promotion');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('does not expire someone who confirmed with !join', () => {
    const eventId = offerSlotToBob();
    service.joinEvent(chatId, bob, 'Bob');

    runScheduler(TTL_MS + HOUR_MS);

    expect(statusOf(eventId, bob)).toBe('joined');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('never expires anything when the timeout is 0', () => {
    const eventId = offerSlotToBob();

    runScheduler(100 * TTL_MS, 0);

    expect(statusOf(eventId, bob)).toBe('pending_promotion');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('leaves promotions alone once the teams have been drawn', () => {
    const eventId = offerSlotToBob();
    db.setGroupsTriggered(eventId);

    runScheduler(TTL_MS + HOUR_MS);

    expect(statusOf(eventId, bob)).toBe('pending_promotion');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('announces in the language of the chat', () => {
    offerSlotToBob();
    db.setLocale(chatId, 'es');

    runScheduler(TTL_MS + HOUR_MS);

    expect(sendMessage.mock.calls[0]![1]).toContain('no confirmó');
  });

  it('starts the clock for promotions that were already pending before the upgrade', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'promo-migration-'));
    const file = path.join(dir, 'events.db');
    try {
      const first = new DatabaseManager(file);
      first.close();

      // Put the file back in its previous shape: no column, one unconfirmed promotion.
      const raw = new Database(file);
      raw.exec(`ALTER TABLE participants DROP COLUMN promoted_at`);
      raw.prepare(`UPDATE meta SET value = '5' WHERE key = 'schema_version'`).run();
      raw.prepare(`INSERT INTO events (chat_id, title, slots, waitlist_enabled, created_by, status) VALUES (?, 'Old', 1, 1, ?, 'active')`).run(chatId, admin);
      raw.prepare(`INSERT INTO participants (event_id, user_id, user_name, status, join_source) VALUES (1, ?, 'Bob', 'pending_promotion', 'join')`).run(bob);
      raw.close();

      const upgraded = new DatabaseManager(file);
      const row = upgraded.getParticipant(1, bob);
      upgraded.close();

      expect(row?.promoted_at).toBeTruthy();
      expect(Date.now() - Date.parse(row!.promoted_at!)).toBeLessThan(60_000);

      // An older release rewrites the version but keeps the column: re-upgrading must not fail.
      const rolledBack = new Database(file);
      rolledBack.prepare(`UPDATE meta SET value = '5' WHERE key = 'schema_version'`).run();
      rolledBack.close();
      expect(() => new DatabaseManager(file).close()).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
