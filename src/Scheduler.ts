import { holdsSpot, type DatabaseManager, type WhatsAppEvent } from './Database.js';
import type { EventService } from './EventService.js';
import { offerButtons, eventButtons, type Button } from './buttons.js';
import { t, type Locale } from './i18n.js';
import { festiveLine } from './festive.js';
import { formatParticipantList } from './participantList.js';
import { formatCountdown, formatEventDate, formatGroups, formatPeriod } from './formatters.js';

/** How long a freed spot waits for its offered person before moving on. */
export const DEFAULT_PROMOTION_TTL_MS = 8 * 60 * 60_000;

/**
 * Events whose draw is being sent, so a slow send is not repeated by the next tick
 * nor by the scheduler a reconnect creates. Kept per database.
 */
const drawsInFlight = new WeakMap<DatabaseManager, Set<number>>();

export class Scheduler {
  private handle: ReturnType<typeof setInterval> | null = null;

  constructor(
    private db: DatabaseManager,
    private eventService: EventService,
    private sendMessage: (chatId: string, text: string, mentions?: string[], buttons?: Button[], plainHint?: string) => Promise<void>,
    private getLocale: (chatId: string) => Locale,
    private nowFn: () => number = Date.now,
    /** 0 turns expiry off. */
    private promotionTtlMs: number = DEFAULT_PROMOTION_TTL_MS,
    private contactNames: Map<string, string> = new Map(),
  ) {}

  start() {
    this.tick();
    this.handle = setInterval(() => this.tick(), 60_000);
  }

  stop() {
    if (this.handle !== null) {
      clearInterval(this.handle);
      this.handle = null;
    }
  }

  private expirePromotions(now: number) {
    if (this.promotionTtlMs <= 0) return;
    for (const item of this.eventService.expireStalePromotions(now, this.promotionTtlMs)) {
      const locale = this.getLocale(item.chatId);
      const expiredNumber = item.expired.userId.split('@')[0] ?? '';
      const nextNumber = item.promoted?.userId.split('@')[0] ?? '';
      const text = item.promoted
        ? t(locale, 'promotionExpiredNext', expiredNumber, item.eventTitle, nextNumber)
        : t(locale, 'promotionExpired', expiredNumber, item.eventTitle);
      const mentions = item.promoted ? [item.expired.userId, item.promoted.userId] : [item.expired.userId];
      const buttons = item.promoted ? offerButtons(item.eventId, locale) : undefined;
      const hint = item.promoted ? t(locale, 'hintAnswerOffer') : undefined;
      this.sendMessage(item.chatId, text, mentions, buttons, hint).catch(console.error);
    }
  }

  /** Recreates a just-concluded event when its chat has auto-repeat on. */
  private autoRepeat(concluded: WhatsAppEvent, now: number) {
    const days = this.db.getAutoRepeatDays(concluded.chat_id);
    if (days === null) return;

    const result = this.eventService.repeatEvent(concluded.chat_id, concluded.created_by, days, now);
    const next = result.success ? this.db.getActiveEvent(concluded.chat_id) : undefined;
    if (!next?.event_at || !next.timezone) {
      console.warn(`Auto-repeat could not create the next "${concluded.title}" for ${concluded.chat_id}: ${result.messageKey}`);
      return;
    }

    const locale = result.locale ?? this.getLocale(concluded.chat_id);
    const dateStr = formatEventDate(next.event_at, next.timezone, locale);
    const text = t(locale, 'eventAutoRepeated', next.title, next.slots, dateStr, formatPeriod(days, locale));
    this.sendMessage(concluded.chat_id, text, undefined, eventButtons(this.db, concluded.chat_id, locale), t(locale, 'hintJoin'))
      .catch(console.error);
  }

  /** Sends a stored draw and forgets it once sent; after a failure the next tick tries again. */
  private async sendDraw(eventId: number, chatId: string, text: string): Promise<void> {
    const inFlight = drawsInFlight.get(this.db) ?? new Set<number>();
    drawsInFlight.set(this.db, inFlight);
    if (inFlight.has(eventId)) return;
    inFlight.add(eventId);
    try {
      await this.sendMessage(chatId, text);
      this.db.clearPendingDraw(eventId, text);
    } catch (err) {
      console.error(`Could not send the teams of event ${eventId} to ${chatId}; will retry:`, err);
    } finally {
      inFlight.delete(eventId);
    }
  }

  private tick() {
    const now = this.nowFn();
    this.expirePromotions(now);
    const events = this.db.getActiveTimedEvents();
    const utcDate = new Date(now);
    const utcHour = utcDate.getUTCHours();
    const utcMin = utcDate.getUTCMinutes();
    const isDailyReminderWindow = utcHour === 9 && utcMin < 2;
    const todayStr = utcDate.toISOString().slice(0, 10);

    for (const event of events) {
      // One chat's failure must not skip the others, nor take the process down
      // through the uncaught-exception handler.
      try {
        this.processEvent(event, now, isDailyReminderWindow, todayStr);
      } catch (err) {
        console.error(`Scheduler failed on event ${event.id} in ${event.chat_id}:`, err);
      }
    }
  }

  private processEvent(event: WhatsAppEvent, now: number, isDailyReminderWindow: boolean, todayStr: string) {
    const locale = this.getLocale(event.chat_id);
    const msUntilEvent = Date.parse(event.event_at!) - now;

    if (msUntilEvent <= 0) {
      // Auto-conclude this event by id. Resolving by chat would re-pick the
      // newest active event, which is not necessarily the expired one.
      this.eventService.concludeEventById(event.id);
      this.sendMessage(event.chat_id, t(locale, 'eventConcluded', event.title)).catch(console.error);
      this.autoRepeat(event, now);
      return;
    }

    if (event.pending_draw_text) {
      void this.sendDraw(event.id, event.chat_id, event.pending_draw_text);
      return;
    }

    // Close-and-group trigger: read live so a setting changed after the event
    // was created still applies to it.
    const groupOffsetMin = this.db.getAutoGroupOffsetMin(event.chat_id);
    if (
      groupOffsetMin &&
      !event.groups_triggered &&
      msUntilEvent <= groupOffsetMin * 60_000
    ) {
      const groupSize = this.db.getGroupSize(event.chat_id);
      const groups = this.eventService.makeGroups(event.id, groupSize);
      const groupsText = formatGroups(groups, groupSize, locale, t);
      const msg = t(locale, 'closedForGroups', event.title) + (groupsText ? `\n\n${groupsText}` : '');
      // Stored before sending, so neither a failed send nor a restart loses the teams.
      this.db.setGroupsTriggered(event.id, msg);
      void this.sendDraw(event.id, event.chat_id, msg);
      return;
    }

    // Daily reminder at ~09:00 UTC (with dedup to prevent double sends)
    if (isDailyReminderWindow && this.db.getRemindersEnabled(event.chat_id)) {
      // Skip reminder once the draw has run or on the event's own UTC day — otherwise
      // participants get a redundant countdown after registrations are already closed.
      if (event.groups_triggered) return;
      const eventDateStr = event.event_at!.slice(0, 10);
      if (eventDateStr === todayStr) return;

      const lastDate = this.db.getLastReminderDate(event.id);
      if (lastDate === todayStr) return;

      this.db.setLastReminderDate(event.id, todayStr);
      const participants = this.db.getParticipants(event.id);
      const joinedCount = participants.filter(p => holdsSpot(p.status)).length;
      const available = event.slots - joinedCount;
      const countdown = formatCountdown(msUntilEvent);
      let text = t(locale, 'reminderMessage', event.title, available, event.slots, countdown);
      let mentions: string[] | undefined;
      if (participants.length > 0) {
        const list = formatParticipantList(participants, this.contactNames, locale);
        text += `\n\n${list.text.trimEnd()}`;
        if (list.mentions.length > 0) mentions = list.mentions;
      }
      const festive = festiveLine(todayStr, locale);
      if (festive) text += `\n\n${festive}`;
      this.sendMessage(event.chat_id, text, mentions, eventButtons(this.db, event.chat_id, locale), t(locale, 'hintJoin'))
        .catch(console.error);
    }
  }
}
