import Database from 'better-sqlite3';
import type { AttendanceRow, MedalRow } from './stats.js';
import path from 'path';
import type { Locale } from './i18n.js';

export interface WhatsAppEvent {
  id: number;
  chat_id: string;
  title: string;
  slots: number;
  waitlist_enabled: number;
  created_by: string;
  status: 'active' | 'cancelled' | 'concluded';
  created_at: string;
  event_at?: string;
  timezone?: string;
  close_and_group_offset_min?: number;
  groups_triggered?: number;
  /** The automatic draw's message while it still has to reach the chat; null once sent. */
  pending_draw_text?: string | null;
  last_reminder_date?: string;
}

export interface Participant {
  id: number;
  event_id: number;
  user_id: string;
  user_name: string;
  status: 'joined' | 'waitlisted' | 'withdrawn' | 'pending_promotion';
  join_source?: 'join' | 'waitlist';
  invited_by?: string;
  invited_by_name?: string;
  joined_at: string;
  cheer_resolved_at?: string;
  /** ISO time the participant was offered a freed spot; set only while `pending_promotion`. */
  promoted_at?: string | null;
}

/**
 * Whether a status occupies one of the event's slots. A pending promotion
 * still holds the spot it was offered, so it counts like a confirmed join.
 */
export function holdsSpot(status: Participant['status']): boolean {
  return status === 'joined' || status === 'pending_promotion';
}

/** One past event in a group, flagged with whether a given user attended it. */
export interface ParticipationRow {
  id: number;
  occurred_at: string;
  participated: number;
}

/**
 * Participant statuses that count as having actually taken part in an event.
 *
 * Only a confirmed spot counts. `pending_promotion` is not listed because it
 * cannot survive an event being concluded: `concludeEvent` settles any kept
 * promotion as `joined` first, so the ambiguous state never reaches history.
 */
const ATTENDED_STATUSES = ['joined'] as const;

const CURRENT_SCHEMA_VERSION = 10;

/** Members per team when a chat has not set its own size. */
export const DEFAULT_GROUP_SIZE = 4;
/** Smallest team size accepted by !groups and !autogroup. */
export const MIN_GROUP_SIZE = 2;

export class DatabaseManager {
  private db: Database.Database;

  constructor(customPath?: string) {
    const dbPath = customPath || (process.env['NODE_ENV'] === 'test' ? ':memory:' : path.join(process.cwd(), 'events.db'));
    this.db = new Database(dbPath);
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        title TEXT NOT NULL,
        slots INTEGER NOT NULL,
        waitlist_enabled INTEGER DEFAULT 1,
        created_by TEXT NOT NULL,
        status TEXT DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS participants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        status TEXT NOT NULL,
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (event_id) REFERENCES events(id)
      );

      CREATE TABLE IF NOT EXISTS chat_settings (
        chat_id TEXT PRIMARY KEY,
        locale TEXT NOT NULL DEFAULT 'en'
      );

      CREATE TABLE IF NOT EXISTS member_names (
        jid TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );

      -- Pool results: the couple that won the top court gets gold, the couple
      -- that lost it silver. A new table needs no migration step.
      CREATE TABLE IF NOT EXISTS medals (
        event_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        medal TEXT NOT NULL CHECK (medal IN ('gold', 'silver')),
        PRIMARY KEY (event_id, user_id),
        FOREIGN KEY (event_id) REFERENCES events(id)
      );
    `);

    // Participation history is read on every join and leave, so keep its two
    // lookups off a full table scan as a group accumulates events.
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_events_chat_status ON events(chat_id, status);
      CREATE INDEX IF NOT EXISTS idx_participants_event_user ON participants(event_id, user_id);
    `);

    const row = this.db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as { value: string } | undefined;
    const version = parseInt(row?.value ?? '0');

    // Migrations and the version bump go in one transaction. Applied piecemeal,
    // an interruption between an ALTER and the version write would leave the
    // recorded version behind the real schema, and the next startup would retry
    // the ALTER and abort with "duplicate column name" from the constructor,
    // leaving the bot unable to start without manual repair.
    this.db.transaction(() => {
      this.applyMigrations(version);
      this.db.prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(String(CURRENT_SCHEMA_VERSION));
    })();
  }

  private applyMigrations(version: number) {
    if (version < 1) {
      this.db.exec(`
        ALTER TABLE participants ADD COLUMN invited_by TEXT;
        ALTER TABLE participants ADD COLUMN invited_by_name TEXT;
      `);
    }

    if (version < 2) {
      this.db.exec(`
        ALTER TABLE events ADD COLUMN event_at TEXT;
        ALTER TABLE events ADD COLUMN timezone TEXT;
        ALTER TABLE events ADD COLUMN close_and_group_offset_min INTEGER;
        ALTER TABLE events ADD COLUMN groups_triggered INTEGER DEFAULT 0;
        ALTER TABLE events ADD COLUMN last_reminder_date TEXT;
        ALTER TABLE chat_settings ADD COLUMN reminders_enabled INTEGER DEFAULT 1;
      `);
    }

    if (version < 3) {
      this.db.exec(`ALTER TABLE participants ADD COLUMN join_source TEXT;`);
    }

    if (version < 4) {
      this.db.exec(`ALTER TABLE participants ADD COLUMN cheer_resolved_at TEXT;`);
    }

    if (version < 5) {
      // Self-joins (no inviter) carry the member's own WhatsApp name, so they
      // seed the name store. All-digit names are skipped: !join stores the
      // JID digits when pushName is missing, and those are not a name.
      // Newest rows go first so INSERT OR IGNORE keeps the latest name.
      this.db.exec(`
        INSERT OR IGNORE INTO member_names (jid, name)
        SELECT user_id, user_name FROM participants
        WHERE invited_by IS NULL AND user_name GLOB '*[^0-9]*'
        ORDER BY id DESC;
      `);
    }

    if (version < 6) {
      // When a freed spot was offered, so an unanswered offer can expire.
      // Offers already open at upgrade time start their clock now rather than
      // expiring on the first tick.
      // The column check keeps a rollback followed by a re-deploy from failing
      // with "duplicate column name": an older release rewrites the recorded
      // schema version but leaves the column behind.
      const columns = this.db.prepare(`PRAGMA table_info(participants)`).all() as Array<{ name: string }>;
      if (!columns.some(c => c.name === 'promoted_at')) {
        this.db.exec(`ALTER TABLE participants ADD COLUMN promoted_at TEXT;`);
      }
      this.db.prepare(`UPDATE participants SET promoted_at = ? WHERE status = 'pending_promotion'`).run(new Date().toISOString());
    }

    if (version < 7) {
      // Days between automatic repeats of a chat's timed event; NULL means off.
      // Column check for the same rollback-then-redeploy reason as above.
      const settingsColumns = this.db.prepare(`PRAGMA table_info(chat_settings)`).all() as Array<{ name: string }>;
      if (!settingsColumns.some(c => c.name === 'auto_repeat_days')) {
        this.db.exec(`ALTER TABLE chat_settings ADD COLUMN auto_repeat_days INTEGER;`);
      }
    }

    if (version < 8) {
      // Minutes before an event at which sign-ups close and teams are drawn;
      // NULL means off. It replaces the per-event --close-and-group flag, so each
      // chat starts from its latest event's offset. Column check as above.
      const settingsColumns = this.db.prepare(`PRAGMA table_info(chat_settings)`).all() as Array<{ name: string }>;
      if (!settingsColumns.some(c => c.name === 'auto_group_offset_min')) {
        this.db.exec(`ALTER TABLE chat_settings ADD COLUMN auto_group_offset_min INTEGER;`);
      }
      this.db.exec(`
        INSERT INTO chat_settings (chat_id, locale, auto_group_offset_min)
        SELECT e.chat_id,
               COALESCE((SELECT locale FROM chat_settings s WHERE s.chat_id = e.chat_id), 'en'),
               e.close_and_group_offset_min
        FROM events e
        WHERE e.id = (SELECT MAX(id) FROM events WHERE chat_id = e.chat_id)
          AND e.close_and_group_offset_min IS NOT NULL
        ON CONFLICT(chat_id) DO UPDATE SET auto_group_offset_min = excluded.auto_group_offset_min
      `);
    }
    if (version < 9) {
      // Members per team for every draw of the chat; NULL means DEFAULT_GROUP_SIZE.
      const settingsColumns = this.db.prepare(`PRAGMA table_info(chat_settings)`).all() as Array<{ name: string }>;
      if (!settingsColumns.some(c => c.name === 'group_size')) {
        this.db.exec(`ALTER TABLE chat_settings ADD COLUMN group_size INTEGER;`);
      }
    }
    if (version < 10) {
      // The automatic draw's message until it is sent, so a failed send or a
      // restart repeats the same teams. Column check as above.
      const eventColumns = this.db.prepare(`PRAGMA table_info(events)`).all() as Array<{ name: string }>;
      if (!eventColumns.some(c => c.name === 'pending_draw_text')) {
        this.db.exec(`ALTER TABLE events ADD COLUMN pending_draw_text TEXT;`);
      }
    }
  }

  getMemberNames(): [string, string][] {
    const rows = this.db.prepare('SELECT jid, name FROM member_names').all() as { jid: string; name: string }[];
    return rows.map(r => [r.jid, r.name]);
  }

  setMemberName(jid: string, name: string): void {
    this.db.prepare('INSERT INTO member_names (jid, name) VALUES (?, ?) ON CONFLICT(jid) DO UPDATE SET name = excluded.name').run(jid, name);
  }

  getLocale(chatId: string): Locale {
    const row = this.db.prepare('SELECT locale FROM chat_settings WHERE chat_id = ?').get(chatId) as { locale: string } | undefined;
    return (row?.locale as Locale) ?? 'en';
  }

  setLocale(chatId: string, locale: Locale): void {
    this.db.prepare('INSERT INTO chat_settings (chat_id, locale) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET locale = excluded.locale').run(chatId, locale);
  }

  createEvent(chatId: string, title: string, slots: number, waitlistEnabled: boolean, createdBy: string, eventAt?: string, timezone?: string): number | bigint {
    const stmt = this.db.prepare(`
      INSERT INTO events (chat_id, title, slots, waitlist_enabled, created_by, event_at, timezone)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(chatId, title, slots, waitlistEnabled ? 1 : 0, createdBy, eventAt ?? null, timezone ?? null);
    return info.lastInsertRowid;
  }

  getEvent(eventId: number): WhatsAppEvent | undefined {
    return this.db.prepare(`SELECT * FROM events WHERE id = ?`).get(eventId) as WhatsAppEvent | undefined;
  }

  getActiveEvent(chatId: string): WhatsAppEvent | undefined {
    return this.db.prepare(`SELECT * FROM events WHERE chat_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`).get(chatId) as WhatsAppEvent | undefined;
  }

  /** Newest event of any status. Ordered by id: created_at only has second resolution. */
  getLastEvent(chatId: string): WhatsAppEvent | undefined {
    return this.db.prepare(`SELECT * FROM events WHERE chat_id = ? ORDER BY id DESC LIMIT 1`).get(chatId) as WhatsAppEvent | undefined;
  }

  /** Newest finished event: the pool a result is recorded against. */
  getLastConcludedEvent(chatId: string): WhatsAppEvent | undefined {
    return this.db.prepare(`SELECT * FROM events WHERE chat_id = ? AND status = 'concluded' ORDER BY id DESC LIMIT 1`).get(chatId) as WhatsAppEvent | undefined;
  }

  getActiveTimedEvents():WhatsAppEvent[] {
    return this.db.prepare(`SELECT * FROM events WHERE status = 'active' AND event_at IS NOT NULL`).all() as WhatsAppEvent[];
  }

  updateEventSchedule(eventId: number | bigint, eventAt: string, timezone: string): void {
    this.db.prepare(`UPDATE events SET event_at = ?, timezone = ?, groups_triggered = 0, pending_draw_text = NULL WHERE id = ?`)
      .run(eventAt, timezone, eventId);
  }

  getLastReminderDate(eventId: number | bigint): string | null {
    const row = this.db.prepare(`SELECT last_reminder_date FROM events WHERE id = ?`).get(eventId) as { last_reminder_date: string | null } | undefined;
    return row?.last_reminder_date ?? null;
  }

  setLastReminderDate(eventId: number | bigint, date: string): void {
    this.db.prepare(`UPDATE events SET last_reminder_date = ? WHERE id = ?`).run(date, eventId);
  }

  /** Closes sign-ups for the draw, keeping its message (if any) until clearPendingDraw. */
  setGroupsTriggered(eventId: number | bigint, pendingDrawText: string | null = null): void {
    this.db.prepare(`UPDATE events SET groups_triggered = 1, pending_draw_text = ? WHERE id = ?`).run(pendingDrawText, eventId);
  }

  /** Forgets the unsent draw. With `text`, only if that is still the draw waiting to be sent. */
  clearPendingDraw(eventId: number | bigint, text?: string): void {
    this.db.prepare(`UPDATE events SET pending_draw_text = NULL WHERE id = ? AND pending_draw_text = COALESCE(?, pending_draw_text)`)
      .run(eventId, text ?? null);
  }

  getRemindersEnabled(chatId: string): boolean {
    const row = this.db.prepare(`SELECT reminders_enabled FROM chat_settings WHERE chat_id = ?`).get(chatId) as { reminders_enabled: number } | undefined;
    return (row?.reminders_enabled ?? 1) === 1;
  }

  setRemindersEnabled(chatId: string, enabled: boolean): void {
    this.db.prepare(
      `INSERT INTO chat_settings (chat_id, locale, reminders_enabled) VALUES (?, COALESCE((SELECT locale FROM chat_settings WHERE chat_id = ?), 'en'), ?)
       ON CONFLICT(chat_id) DO UPDATE SET reminders_enabled = excluded.reminders_enabled`
    ).run(chatId, chatId, enabled ? 1 : 0);
  }

  /** Days between automatic repeats of this chat's timed event, or null when off. */
  getAutoRepeatDays(chatId: string): number | null {
    const row = this.db.prepare(`SELECT auto_repeat_days FROM chat_settings WHERE chat_id = ?`).get(chatId) as { auto_repeat_days: number | null } | undefined;
    return row?.auto_repeat_days ?? null;
  }

  setAutoRepeatDays(chatId: string, days: number | null): void {
    this.db.prepare(
      `INSERT INTO chat_settings (chat_id, locale, auto_repeat_days) VALUES (?, COALESCE((SELECT locale FROM chat_settings WHERE chat_id = ?), 'en'), ?)
       ON CONFLICT(chat_id) DO UPDATE SET auto_repeat_days = excluded.auto_repeat_days`
    ).run(chatId, chatId, days);
  }

  /** Minutes before the event at which sign-ups close and teams are drawn, or null when off. */
  getAutoGroupOffsetMin(chatId: string): number | null {
    const row = this.db.prepare(`SELECT auto_group_offset_min FROM chat_settings WHERE chat_id = ?`).get(chatId) as { auto_group_offset_min: number | null } | undefined;
    return row?.auto_group_offset_min ?? null;
  }

  setAutoGroupOffsetMin(chatId: string, minutes: number | null): void {
    this.db.prepare(
      `INSERT INTO chat_settings (chat_id, locale, auto_group_offset_min) VALUES (?, COALESCE((SELECT locale FROM chat_settings WHERE chat_id = ?), 'en'), ?)
       ON CONFLICT(chat_id) DO UPDATE SET auto_group_offset_min = excluded.auto_group_offset_min`
    ).run(chatId, chatId, minutes);
  }

  /** Members per team for this chat's draws (automatic, re-posted and !groups without a size). */
  getGroupSize(chatId: string): number {
    const row = this.db.prepare(`SELECT group_size FROM chat_settings WHERE chat_id = ?`).get(chatId) as { group_size: number | null } | undefined;
    return row?.group_size ?? DEFAULT_GROUP_SIZE;
  }

  setGroupSize(chatId: string, size: number): void {
    this.db.prepare(
      `INSERT INTO chat_settings (chat_id, locale, group_size) VALUES (?, COALESCE((SELECT locale FROM chat_settings WHERE chat_id = ?), 'en'), ?)
       ON CONFLICT(chat_id) DO UPDATE SET group_size = excluded.group_size`
    ).run(chatId, chatId, size);
  }

  addParticipant(eventId: number | bigint, userId: string, userName: string, status: Participant['status'], invitedBy?: string, invitedByName?: string, joinSource?: 'join' | 'waitlist') {
    const stmt = this.db.prepare(`
      INSERT INTO participants (event_id, user_id, user_name, status, invited_by, invited_by_name, join_source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(eventId, userId, userName, status, invitedBy ?? null, invitedByName ?? null, joinSource ?? null);
  }

  getParticipants(eventId: number | bigint): Participant[] {
    return this.db.prepare(`SELECT * FROM participants WHERE event_id = ? AND status IN ('joined', 'waitlisted', 'pending_promotion') ORDER BY joined_at ASC, id ASC`).all(eventId) as Participant[];
  }

  getParticipant(eventId: number | bigint, userId: string): Participant | undefined {
    return this.db.prepare(`SELECT * FROM participants WHERE event_id = ? AND user_id = ? AND status NOT IN ('withdrawn')`).get(eventId, userId) as Participant | undefined;
  }

  updateParticipantStatus(eventId: number | bigint, userId: string, status: Participant['status'], at: Date = new Date()) {
    // The offer clock runs only while a spot is on offer.
    const promotedAt = status === 'pending_promotion' ? at.toISOString() : null;
    return this.db.prepare(`UPDATE participants SET status = ?, promoted_at = ? WHERE event_id = ? AND user_id = ? AND status NOT IN ('withdrawn')`).run(status, promotedAt, eventId, userId);
  }

  /**
   * Offers that went unanswered since `cutoffIso`, on events still open for
   * changes. Once the teams are drawn a pending person is already in a team,
   * so those events are left alone.
   */
  getStalePromotions(cutoffIso: string): Array<Participant & { chat_id: string; event_title: string }> {
    return this.db.prepare(`
      SELECT p.*, e.chat_id AS chat_id, e.title AS event_title
      FROM participants p
      JOIN events e ON e.id = p.event_id
      WHERE p.status = 'pending_promotion'
        AND p.promoted_at IS NOT NULL
        AND p.promoted_at <= ?
        AND e.status = 'active'
        AND COALESCE(e.groups_triggered, 0) = 0
      ORDER BY p.promoted_at ASC, p.id ASC
    `).all(cutoffIso) as Array<Participant & { chat_id: string; event_title: string }>;
  }

  /**
   * True when this user's cheer for this event has already been settled.
   *
   * Settled means either a cheer was sent, or they held a real spot and gave it
   * up. The second case matters because withdrawing from a spot triggers the
   * streak-lost warning, so cheering the same streak on a rejoin would
   * contradict a message the group just saw. Giving up a mere waitlist place
   * settles nothing: no spot was held and no warning was sent.
   *
   * Checked across every row the user has for the event, including withdrawn
   * ones, because leaving and rejoining inserts a fresh row.
   */
  isCheerResolved(eventId: number | bigint, userId: string): boolean {
    const row = this.db.prepare(
      `SELECT 1 FROM participants WHERE event_id = ? AND user_id = ? AND cheer_resolved_at IS NOT NULL LIMIT 1`
    ).get(eventId, userId);
    return row !== undefined;
  }

  /**
   * Records that this user's cheer for this event is settled.
   *
   * Deliberately does not exclude withdrawn rows: withdrawing from a spot is
   * itself a reason to settle, and by then the row is already withdrawn.
   */
  markCheerResolved(eventId: number | bigint, userId: string): void {
    this.db.prepare(
      `UPDATE participants SET cheer_resolved_at = ? WHERE event_id = ? AND user_id = ?`
    ).run(new Date().toISOString(), eventId, userId);
  }

  withdrawParticipant(eventId: number | bigint, userId: string) {
    return this.db.prepare(`UPDATE participants SET status = 'withdrawn' WHERE event_id = ? AND user_id = ? AND status NOT IN ('withdrawn')`).run(eventId, userId);
  }

  cancelEvent(eventId: number | bigint) {
    return this.db.prepare(`UPDATE events SET status = 'cancelled' WHERE id = ?`).run(eventId);
  }

  /**
   * Concludes an event, settling any kept promotion as a confirmed spot first.
   *
   * A `pending_promotion` participant was offered a freed spot and has not
   * declined it, so they kept it (an unanswered offer older than the promotion
   * timeout is withdrawn by the scheduler before it gets this far): the slot was counted against the event's
   * capacity, they were listed among the participants, and `makeGroups` drew
   * them into the teams. Declining turns the row into `withdrawn` instead, so
   * anything still pending when the event ends really did take part. Settling
   * it here keeps attendance history consistent with what the bot did, rather
   * than leaving an ambiguous state for every reader to reinterpret.
   */
  concludeEvent(eventId: number | bigint) {
    const settleAndConclude = this.db.transaction((id: number | bigint) => {
      this.db.prepare(`UPDATE participants SET status = 'joined' WHERE event_id = ? AND status = 'pending_promotion'`).run(id);
      return this.db.prepare(`UPDATE events SET status = 'concluded' WHERE id = ?`).run(id);
    });
    return settleAndConclude(eventId);
  }

  updateEventSlots(eventId: number | bigint, slots: number) {
    return this.db.prepare(`UPDATE events SET slots = ? WHERE id = ?`).run(slots, eventId);
  }

  updateEventTitle(eventId: number | bigint, title: string) {
    return this.db.prepare(`UPDATE events SET title = ? WHERE id = ?`).run(title, eventId);
  }

  getNextInWaitlist(eventId: number | bigint): Participant | undefined {
    return this.db.prepare(`SELECT * FROM participants WHERE event_id = ? AND status = 'waitlisted' AND join_source = 'join' ORDER BY joined_at ASC, id ASC LIMIT 1`).get(eventId) as Participant | undefined;
  }

  getAutoPromotableWaitlist(eventId: number | bigint): Participant[] {
    return this.db.prepare(`SELECT * FROM participants WHERE event_id = ? AND status = 'waitlisted' AND join_source = 'join' ORDER BY joined_at ASC, id ASC`).all(eventId) as Participant[];
  }

  /**
   * Returns one user's attendance history for a group, oldest event first.
   *
   * Only concluded events with a scheduled date are history: untimed events are
   * never auto-concluded, so counting them would read as a missed event forever,
   * and cancelled events never happened so they cannot break a streak.
   */
  getParticipationHistory(chatId: string, userId: string): ParticipationRow[] {
    const attendedPlaceholders = ATTENDED_STATUSES.map(() => '?').join(', ');
    return this.db.prepare(`
      SELECT e.id AS id,
             e.event_at AS occurred_at,
             CASE WHEN EXISTS (
               SELECT 1 FROM participants p
               WHERE p.event_id = e.id AND p.user_id = ?
                 AND p.status IN (${attendedPlaceholders})
             ) THEN 1 ELSE 0 END AS participated
      FROM events e
      WHERE e.chat_id = ?
        AND e.status = 'concluded'
        AND e.event_at IS NOT NULL
      ORDER BY e.event_at ASC, e.id ASC
    `).all(userId, ...ATTENDED_STATUSES, chatId) as ParticipationRow[];
  }

  /**
   * What the stats leaderboard needs for one group: its finished, dated events
   * oldest first (the same definition of history the streaks use) and every
   * confirmed spot in them. Guests are left out: they have no history of their own.
   */
  getAttendanceStats(chatId: string): { events: Array<{ id: number; occurred_at: string }>; attendance: AttendanceRow[] } {
    const events = this.db.prepare(`
      SELECT id, event_at AS occurred_at
      FROM events
      WHERE chat_id = ? AND status = 'concluded' AND event_at IS NOT NULL
      ORDER BY event_at ASC, id ASC
    `).all(chatId) as Array<{ id: number; occurred_at: string }>;

    const attendedPlaceholders = ATTENDED_STATUSES.map(() => '?').join(', ');
    const attendance = this.db.prepare(`
      SELECT p.event_id AS event_id, p.user_id AS user_id, p.user_name AS user_name
      FROM participants p
      JOIN events e ON e.id = p.event_id
      WHERE e.chat_id = ? AND e.status = 'concluded' AND e.event_at IS NOT NULL
        AND p.status IN (${attendedPlaceholders})
        AND p.user_id NOT LIKE 'guest:%'
      ORDER BY e.event_at ASC, e.id ASC, p.id ASC
    `).all(chatId, ...ATTENDED_STATUSES) as AttendanceRow[];

    return { events, attendance };
  }

  /** Replaces an event's result as a whole, so a corrected !result leaves no stale medal behind. */
  setEventMedals(eventId: number | bigint, rows: readonly MedalRow[]): void {
    const insert = this.db.prepare(`INSERT INTO medals (event_id, user_id, user_name, medal) VALUES (?, ?, ?, ?)`);
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM medals WHERE event_id = ?`).run(eventId);
      for (const row of rows) insert.run(eventId, row.user_id, row.user_name, row.medal);
    })();
  }

  /** An event's medals in the order they were recorded: gold couple first. */
  getEventMedals(eventId: number | bigint): MedalRow[] {
    return this.db.prepare(`SELECT event_id, user_id, user_name, medal FROM medals WHERE event_id = ? ORDER BY rowid`).all(eventId) as MedalRow[];
  }

  /**
   * What the medal board needs for one group: how many pools have a result and
   * every member's medal, oldest first so the last name seen is the current
   * one. Ordered by id, not event_at, which is NULL for untimed events. Guests
   * are left out, as on the attendance board.
   */
  getChatMedals(chatId: string): { pools: number; medals: MedalRow[] } {
    const { pools } = this.db.prepare(`
      SELECT COUNT(DISTINCT m.event_id) AS pools
      FROM medals m JOIN events e ON e.id = m.event_id
      WHERE e.chat_id = ? AND m.user_id NOT LIKE 'guest:%'
    `).get(chatId) as { pools: number };

    const medals = this.db.prepare(`
      SELECT m.event_id AS event_id, m.user_id AS user_id, m.user_name AS user_name, m.medal AS medal
      FROM medals m JOIN events e ON e.id = m.event_id
      WHERE e.chat_id = ? AND m.user_id NOT LIKE 'guest:%'
      ORDER BY e.id ASC, m.rowid ASC
    `).all(chatId) as MedalRow[];

    return { pools, medals };
  }

  clearDatabase() {
    this.db.prepare('DELETE FROM medals').run();
    this.db.prepare('DELETE FROM participants').run();
    this.db.prepare('DELETE FROM events').run();
    this.db.prepare('DELETE FROM chat_settings').run();
    this.db.prepare(`DELETE FROM meta`).run();
  }

  close() {
    this.db.close();
  }
}
