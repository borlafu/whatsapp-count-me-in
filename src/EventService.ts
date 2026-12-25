import { DatabaseManager, DEFAULT_GROUP_SIZE, holdsSpot, type Participant, type WhatsAppEvent } from './Database.js';
import type { Locale, MessageTemplates } from './i18n.js';
import { formatEventDate, formatAbsenceGap, addDaysLocal } from './formatters.js';
import { t } from './i18n.js';
import { findByName } from './nameMatch.js';
import { summarizeHistory, selectJoinCheer, STREAK_LOSS_MIN } from './participation.js';
import { COUPLE_SIZE, RESULT_SLOTS, type ResultTarget } from './results.js';
import type { MedalRow } from './stats.js';

export interface StatusData {
  title: string;
  slots: number;
  participants: Participant[];
  event_at: string | undefined;
  timezone: string | undefined;
}

export interface ExpiredPromotion {
  chatId: string;
  eventId: number;
  eventTitle: string;
  expired: { userId: string; userName: string };
  promoted?: { userId: string; userName: string };
}

export interface ServiceResult {
  success: boolean;
  messageKey: keyof MessageTemplates;
  params?: any[];
  mentions?: string[];
  showStatus?: boolean;
  groupsUpdated?: boolean;
  promotion?: {
    eventId: number;
    userId: string;
    userName: string;
    eventTitle: string;
  };
  promotions?: Array<{ userId: string; userName: string }>;
  data?: StatusData;
  /**
   * The locale this result was built with, when the method resolved one.
   *
   * The handler renders with this rather than its own snapshot. Both read the
   * same chat setting, but a !lang command arriving in another batch during an
   * awaited group-metadata lookup can change it in between, which would
   * otherwise split a single reply across two languages.
   */
  locale?: Locale;
  cheer?: ServiceCheer;
  streakLoss?: { userId: string; streak: number };
}

/**
 * A cheer names its own template key. Typing the key against MessageTemplates
 * keeps a typo or a reordered signature a compile error, since CommandHandler
 * deliberately swallows cheer send failures at runtime.
 */
export interface ServiceCheer {
  messageKey: keyof MessageTemplates;
  params: any[];
  mentions: string[];
}

function isPast(isoDate: string, now: number = Date.now()): boolean {
  return Date.parse(isoDate) <= now;
}

/** Guest sign-ups get a synthetic id per invite, so they have no history to read. */
function isGuestId(userId: string): boolean {
  return userId.startsWith('guest:');
}

export class EventService {
  constructor(private db: DatabaseManager) { }

  createEvent(chatId: string, title: string, slots: number, userId: string, eventAt?: string, timezone?: string, now: number = Date.now()): ServiceResult {
    const locale = this.db.getLocale(chatId);
    const existing = this.db.getActiveEvent(chatId);
    if (existing) {
      return { success: false, messageKey: 'activeEventExists', locale };
    }
    // A past date would be auto-concluded by the Scheduler seconds later.
    if (eventAt && isPast(eventAt, now)) {
      return { success: false, messageKey: 'eventInPast', locale };
    }

    this.db.createEvent(chatId, title, slots, true, userId, eventAt, timezone);

    if (eventAt && timezone) {
      const dateStr = formatEventDate(eventAt, timezone, locale);
      return { success: true, messageKey: 'eventScheduled', params: [title, slots, dateStr], locale };
    }
    return { success: true, messageKey: 'eventCreated', params: [title, slots], locale };
  }

  /**
   * Creates an event as a copy of the chat's latest one, `days` later. When the
   * latest event is long past, steps forward by the period until the date is
   * upcoming, so a skipped week does not produce an event in the past.
   */
  repeatEvent(chatId: string, userId: string, days: number, now: number = Date.now()): ServiceResult {
    const locale = this.db.getLocale(chatId);
    if (this.db.getActiveEvent(chatId)) {
      return { success: false, messageKey: 'activeEventExists', locale };
    }
    const last = this.db.getLastEvent(chatId);
    if (!last?.event_at || !last.timezone) {
      return { success: false, messageKey: 'noEventToRepeat', locale };
    }

    let eventAt = addDaysLocal(last.event_at, last.timezone, days);
    while (isPast(eventAt, now)) {
      eventAt = addDaysLocal(eventAt, last.timezone, days);
    }
    return this.createEvent(chatId, last.title, last.slots, userId, eventAt, last.timezone, now);
  }

  rescheduleEvent(chatId: string, eventAt: string, timezone: string): ServiceResult {
    const locale = this.db.getLocale(chatId);
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent', locale };
    if (isPast(eventAt)) return { success: false, messageKey: 'eventInPast', locale };
    this.db.updateEventSchedule(event.id, eventAt, timezone);
    const dateStr = formatEventDate(eventAt, timezone, locale);
    return { success: true, messageKey: 'eventRescheduled', params: [dateStr], locale };
  }

  /**
   * Builds the cheer for a join that just took a real spot, based on the user's
   * history in this group alone. Returns undefined when the join is unremarkable.
   */
  private buildJoinCheer(chatId: string, eventId: number | bigint, userId: string, locale: Locale): ServiceCheer | undefined {
    if (isGuestId(userId)) return undefined;

    // History only covers past events, so it reads the same before and after a
    // withdrawal from the current one. Without this guard, leaving and rejoining
    // would replay the cheer, contradicting the streak-lost warning in between.
    // See isCheerResolved for what counts as settled.
    if (this.db.isCheerResolved(eventId, userId)) return undefined;

    const summary = summarizeHistory(this.db.getParticipationHistory(chatId, userId));
    const cheer = selectJoinCheer(summary, Date.now());
    if (!cheer) return undefined;

    const mention = userId.split('@')[0] ?? '';
    if (cheer.key === 'cheerStreak') {
      return { messageKey: cheer.key, params: [mention, cheer.streak], mentions: [userId] };
    }
    if (cheer.key === 'cheerComeback') {
      return { messageKey: cheer.key, params: [mention, formatAbsenceGap(cheer.gapMs, locale, t)], mentions: [userId] };
    }
    return { messageKey: cheer.key, params: [mention], mentions: [userId] };
  }

  /**
   * Returns the streak the user stands to lose by withdrawing: the run of past
   * events they attended plus the event they are pulling out of.
   */
  private buildStreakLoss(chatId: string, userId: string): { userId: string; streak: number } | undefined {
    if (isGuestId(userId)) return undefined;

    const summary = summarizeHistory(this.db.getParticipationHistory(chatId, userId));
    const streak = summary.currentStreak + 1;
    if (streak < STREAK_LOSS_MIN) return undefined;
    return { userId, streak };
  }

  joinEvent(chatId: string, userId: string, userName: string, forceWaitlist: boolean = false): ServiceResult {
    const locale = this.db.getLocale(chatId);
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent', locale };

    const existing = this.db.getParticipant(event.id, userId);
    if (existing) {
      if (existing.status === 'pending_promotion') {
        this.db.updateParticipantStatus(event.id, userId, 'joined');
        const result: ServiceResult = {
          success: true,
          messageKey: 'confirmedSpot',
          params: [userId.split('@')[0], event.title],
          mentions: [userId],
          showStatus: true,
          groupsUpdated: !!event.groups_triggered,
          locale
        };
        const cheer = this.buildJoinCheer(chatId, event.id, userId, locale);
        if (cheer) {
          this.db.markCheerResolved(event.id, userId);
          result.cheer = cheer;
        }
        return result;
      }
      return {
        success: false,
        messageKey: existing.status === 'joined' ? 'alreadyJoined' : 'alreadyWaitlisted',
        locale
      };
    }

    if (event.groups_triggered) {
      return { success: false, messageKey: 'registrationsClosed', locale };
    }

    const participants = this.db.getParticipants(event.id);
    const joinedCount = participants.filter((p: Participant) => holdsSpot(p.status)).length;

    if (!forceWaitlist && joinedCount < event.slots) {
      // Build the cheer before inserting, so isCheerResolved is read against the
      // rows that existed before this join, then record it against the new row.
      const cheer = this.buildJoinCheer(chatId, event.id, userId, locale);
      this.db.addParticipant(event.id, userId, userName, 'joined', undefined, undefined, 'join');
      const result: ServiceResult = {
        success: true,
        messageKey: 'joined',
        params: [userId.split('@')[0], event.title],
        mentions: [userId],
        showStatus: true,
        locale
      };
      if (cheer) {
        this.db.markCheerResolved(event.id, userId);
        result.cheer = cheer;
      }
      return result;
    } else if (event.waitlist_enabled) {
      this.db.addParticipant(event.id, userId, userName, 'waitlisted', undefined, undefined, forceWaitlist ? 'waitlist' : 'join');
      return {
        success: true,
        messageKey: 'joinedWaitlist',
        params: [userId.split('@')[0], event.title],
        mentions: [userId],
        showStatus: true,
        locale
      };
    } else {
      return { success: false, messageKey: 'eventFullNoWaitlist', locale };
    }
  }

  inviteGuest(chatId: string, inviterId: string, inviterName: string, guestName: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };

    if (event.groups_triggered) {
      return { success: false, messageKey: 'registrationsClosed' };
    }

    const guestId = `guest:${Date.now()}:${inviterId.split('@')[0]}`;
    const participants = this.db.getParticipants(event.id);
    const joinedCount = participants.filter((p: Participant) => holdsSpot(p.status)).length;

    if (joinedCount < event.slots) {
      this.db.addParticipant(event.id, guestId, guestName, 'joined', inviterId, inviterName);
      return {
        success: true,
        messageKey: 'guestJoined',
        params: [guestName, inviterName, event.title],
        showStatus: true
      };
    } else if (event.waitlist_enabled) {
      this.db.addParticipant(event.id, guestId, guestName, 'waitlisted', inviterId, inviterName);
      return {
        success: true,
        messageKey: 'guestJoinedWaitlist',
        params: [guestName, inviterName, event.title],
        showStatus: true
      };
    } else {
      return { success: false, messageKey: 'eventFullNoWaitlist' };
    }
  }

  leaveEvent(chatId: string, userId: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };

    const participant = this.db.getParticipant(event.id, userId);
    if (!participant) return { success: false, messageKey: 'notSignedUp' };

    return this.performWithdrawal(event, participant);
  }

  /**
   * Everyone on the event in the order !status numbers them, so an index typed
   * by a user means the same row here as the one they were looking at.
   */
  private displayList(eventId: number | bigint): Participant[] {
    const participants = this.db.getParticipants(eventId);
    return [
      ...participants.filter(p => holdsSpot(p.status)),
      ...participants.filter(p => p.status === 'waitlisted'),
    ];
  }

  leaveByIndex(chatId: string, requesterId: string, isAdmin: boolean, index: number): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };

    const participant = this.displayList(event.id)[index - 1];
    if (!participant) return { success: false, messageKey: 'leaveIndexInvalid' };

    return this.withdrawTarget(event, participant, requesterId, isAdmin);
  }

  /**
   * Withdraws the one person a typed name refers to. Refuses to act on an
   * ambiguous name rather than pick: "!leave Juanlu" silently withdrawing the
   * wrong person is the whole reason this path exists.
   */
  leaveByName(chatId: string, requesterId: string, isAdmin: boolean, name: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };

    const allDisplay = this.displayList(event.id);
    const matches = findByName(allDisplay, name);
    if (matches.length === 0) {
      return { success: false, messageKey: 'leaveNameNotFound', params: [name] };
    }
    if (matches.length > 1) {
      const options = matches.map(p => `${allDisplay.indexOf(p) + 1}. ${p.user_name}`).join(', ');
      return { success: false, messageKey: 'leaveNameAmbiguous', params: [name, options] };
    }

    return this.withdrawTarget(event, matches[0]!, requesterId, isAdmin);
  }

  /**
   * Withdraws a mentioned member. WhatsApp reports the same person under
   * several ids (phone number, LID), and the sign-up was stored under whichever
   * one was current then, so every known id is tried before falling back to the
   * display name.
   */
  leaveByUserIds(chatId: string, requesterId: string, isAdmin: boolean, userIds: readonly string[], displayName: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };

    const participant = this.displayList(event.id).find(p => userIds.includes(p.user_id));
    if (!participant) {
      return this.leaveByName(chatId, requesterId, isAdmin, displayName);
    }

    return this.withdrawTarget(event, participant, requesterId, isAdmin);
  }

  /**
   * The single authorization gate for removing a resolved participant, shared
   * by every targeted path so index, name and mention can never disagree.
   */
  private withdrawTarget(event: WhatsAppEvent, participant: Participant, requesterId: string, isAdmin: boolean): ServiceResult {
    const isSelf = participant.user_id === requesterId;
    const isMyGuest = participant.invited_by === requesterId;

    if (!isAdmin && !isSelf && !isMyGuest) {
      return { success: false, messageKey: 'notAuthorizedToLeave' };
    }

    return this.performWithdrawal(event, participant, requesterId);
  }

  private performWithdrawal(event: WhatsAppEvent, participant: Participant, requesterId?: string): ServiceResult {
    if (event.groups_triggered && !this.db.getNextInWaitlist(event.id)) {
      return { success: false, messageKey: 'leaveLockedNoWaitlist' };
    }

    const oldStatus = participant.status;
    // Only a real spot carries a streak; a waitlisted signup never held one.
    // The warning is second person ("you have lost your streak"), so it is only
    // for someone who chose to leave — never for a member an admin removed.
    const isSelfWithdrawal = !requesterId || requesterId === participant.user_id;
    const heldASpot = holdsSpot(oldStatus);
    const streakLoss = isSelfWithdrawal && heldASpot
      ? this.buildStreakLoss(event.chat_id, participant.user_id)
      : undefined;
    this.db.withdrawParticipant(event.id, participant.user_id);

    let messageKey: keyof MessageTemplates = 'withdrawn';
    let params: any[] = [participant.user_id.split('@')[0], event.title];
    let mentions: string[] = [participant.user_id];

    if (participant.invited_by && requesterId && participant.user_id !== requesterId) {
      messageKey = 'guestWithdrawn';
      params = [participant.user_name, event.title, requesterId.split('@')[0]];
      mentions = [requesterId];
    }

    // Giving up a real spot settles the cheer for this event even when no cheer
    // was ever sent. Otherwise a rejoin could celebrate the very streak the
    // withdrawal just warned about losing. A waitlist place settles nothing.
    if (heldASpot && !isGuestId(participant.user_id)) {
      this.db.markCheerResolved(event.id, participant.user_id);
    }

    const result: ServiceResult = {
      success: true,
      messageKey,
      params,
      mentions,
      showStatus: true
    };

    if (streakLoss) result.streakLoss = streakLoss;

    if (holdsSpot(oldStatus)) {
      const next = this.db.getNextInWaitlist(event.id);
      if (next) {
        this.db.updateParticipantStatus(event.id, next.user_id, 'pending_promotion');
        result.promotion = {
          eventId: event.id,
          userId: next.user_id,
          userName: next.user_name,
          eventTitle: event.title
        };
      }
    }

    return result;
  }

  /**
   * Takes back every freed spot that has gone unanswered for `ttlMs` and offers
   * it to the next person on the waitlist, if there is one.
   *
   * Silence used to keep the spot for good, which let someone who never reads
   * the chat block a slot until the event ended.
   */
  expireStalePromotions(nowMs: number, ttlMs: number): ExpiredPromotion[] {
    const stale = this.db.getStalePromotions(new Date(nowMs - ttlMs).toISOString());
    return stale.map(row => {
      this.db.withdrawParticipant(row.event_id, row.user_id);
      const next = this.db.getNextInWaitlist(row.event_id);
      if (next) this.db.updateParticipantStatus(row.event_id, next.user_id, 'pending_promotion', new Date(nowMs));
      return {
        chatId: row.chat_id,
        eventId: row.event_id,
        eventTitle: row.event_title,
        expired: { userId: row.user_id, userName: row.user_name },
        ...(next ? { promoted: { userId: next.user_id, userName: next.user_name } } : {}),
      };
    });
  }

  renameEvent(chatId: string, newTitle: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };
    this.db.updateEventTitle(event.id, newTitle);
    return { success: true, messageKey: 'eventRenamed', params: [event.title, newTitle] };
  }

  resizeEvent(chatId: string, newSlots: number): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEvent' };
    if (newSlots <= 0) return { success: false, messageKey: 'resizeInvalidSlots' };

    const participants = this.db.getParticipants(event.id);
    const joined = participants.filter(p => holdsSpot(p.status));

    if (newSlots < joined.length) {
      // Downsize: move last-joined participants to waitlist (in reverse order so earliest-demoted ends up first in waitlist)
      const toMove = joined.slice(newSlots).reverse();
      for (const p of toMove) {
        this.db.updateParticipantStatus(event.id, p.user_id, 'waitlisted');
      }
      this.db.updateEventSlots(event.id, newSlots);
      return { success: true, messageKey: 'eventResized', params: [event.title, newSlots], showStatus: true };
    }

    this.db.updateEventSlots(event.id, newSlots);

    // Upsize: auto-promote eligible waitlisters (join_source = 'join') up to the new available slots.
    // These promotions deliberately do not cheer. A cheer belongs to someone who
    // chose to take a spot, and nobody confirms an upsize: they are moved in
    // without asking. A promotion the user does confirm is cheered by joinEvent's
    // confirmedSpot branch instead. Missing the cheer here is accepted.
    const availableSlots = newSlots - joined.length;
    if (availableSlots > 0) {
      const promotable = this.db.getAutoPromotableWaitlist(event.id).slice(0, availableSlots);
      for (const p of promotable) {
        this.db.updateParticipantStatus(event.id, p.user_id, 'joined');
      }
      if (promotable.length > 0) {
        return {
          success: true,
          messageKey: 'eventResized',
          params: [event.title, newSlots],
          showStatus: true,
          promotions: promotable.map(p => ({ userId: p.user_id, userName: p.user_name }))
        };
      }
    }

    return { success: true, messageKey: 'eventResized', params: [event.title, newSlots], showStatus: true };
  }

  cancelEvent(chatId: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEventCancel' };

    this.db.cancelEvent(event.id);
    return { success: true, messageKey: 'eventCancelled', params: [event.title] };
  }

  /**
   * Concludes one specific event. Callers that already hold an event — the
   * scheduler iterating expired events — must use this rather than the
   * chat-based variant, which re-resolves to whichever event is newest and can
   * therefore conclude a different one than the caller was looking at.
   */
  concludeEventById(eventId: number | bigint): void {
    this.db.concludeEvent(eventId);
  }

  concludeEvent(chatId: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEventConclude' };

    // Concluding early would put a future event into participation history,
    // where it counts as a past event everyone who had not signed up yet
    // missed — resetting their streaks over an event that has not happened.
    // The !finish alias reads like "close sign-ups", so this is easy to hit.
    if (event.event_at && Date.parse(event.event_at) > Date.now()) {
      return { success: false, messageKey: 'concludeBeforeEventTime' };
    }

    this.db.concludeEvent(event.id);
    return { success: true, messageKey: 'eventConcluded', params: [event.title] };
  }

  getStatus(chatId: string): ServiceResult {
    const event = this.db.getActiveEvent(chatId);
    if (!event) return { success: false, messageKey: 'noActiveEventStatus' };

    const participants = this.db.getParticipants(event.id);
    return {
      success: true,
      messageKey: 'statusHeader',
      params: [event.title],
      data: {
        title: event.title,
        slots: event.slots,
        participants,
        event_at: event.event_at,
        timezone: event.timezone,
      }
    };
  }

  /**
   * Records the pool result of the chat's last finished event: the first
   * couple named gets gold, the second silver. Timed events conclude at their
   * start time, so by the end of play this is the pool just played, even when
   * auto-repeat has already opened the next one. Recording again replaces it.
   *
   * Every name must point at exactly one person who held a spot in that event;
   * anything else rejects the whole result rather than record part of it.
   */
  recordResult(chatId: string, targets: readonly ResultTarget[]): ServiceResult {
    const locale = this.db.getLocale(chatId);
    if (targets.length !== RESULT_SLOTS) return { success: false, messageKey: 'resultNeedsFour', locale };

    const event = this.db.getLastConcludedEvent(chatId);
    if (!event) return { success: false, messageKey: 'resultNoEvent', locale };

    const players = this.db.getParticipants(event.id).filter(p => holdsSpot(p.status));
    const chosen: Participant[] = [];
    for (const target of targets) {
      // A mention names one member exactly: if they did not play, a player
      // with a similar name must not take their medal.
      const matches = target.userIds.length > 0
        ? players.filter(p => target.userIds.includes(p.user_id))
        : findByName(players, target.name);
      if (matches.length === 0) return { success: false, messageKey: 'resultNotFound', params: [target.name, event.title], locale };
      if (matches.length > 1) {
        return { success: false, messageKey: 'resultAmbiguous', params: [target.name, matches.map(p => p.user_name).join(', ')], locale };
      }
      if (chosen.some(p => p.user_id === matches[0]!.user_id)) {
        return { success: false, messageKey: 'resultDuplicate', params: [matches[0]!.user_name], locale };
      }
      chosen.push(matches[0]!);
    }

    this.db.setEventMedals(event.id, chosen.map((p, i): MedalRow => ({
      event_id: event.id,
      user_id: p.user_id,
      user_name: p.user_name,
      medal: i < COUPLE_SIZE ? 'gold' : 'silver',
    })));
    return this.getResult(chatId);
  }

  /** The last finished event's pool result, or why there is none to show. */
  getResult(chatId: string): ServiceResult {
    const locale = this.db.getLocale(chatId);
    const event = this.db.getLastConcludedEvent(chatId);
    if (!event) return { success: false, messageKey: 'resultNoEvent', locale };

    const medals = this.db.getEventMedals(event.id);
    if (medals.length === 0) return { success: false, messageKey: 'resultNone', params: [event.title], locale };

    const couple = (medal: MedalRow['medal']) => medals.filter(m => m.medal === medal).map(m => m.user_name).join(' & ');
    const date = event.event_at && event.timezone ? formatEventDate(event.event_at, event.timezone, locale) : '';
    return { success: true, messageKey: 'resultPodium', params: [event.title, date, couple('gold'), couple('silver')], locale };
  }

  makeGroups(eventId: number, membersPerGroup: number = DEFAULT_GROUP_SIZE): Participant[][] {
    const participants = this.db.getParticipants(eventId);
    const joined = participants.filter(p => holdsSpot(p.status));

    if (joined.length === 0) return [];

    for (let i = joined.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = joined[i]!; joined[i] = joined[j]!; joined[j] = tmp;
    }

    const numGroups = Math.ceil(joined.length / membersPerGroup);
    const groups: Participant[][] = Array.from({ length: numGroups }, () => []);

    for (let i = 0; i < joined.length; i++) {
      groups[i % numGroups]!.push(joined[i]!);
    }

    return groups;
  }
}
