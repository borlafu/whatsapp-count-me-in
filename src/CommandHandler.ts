import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { getInteractiveResponse, jidNormalizedUser } from '@whiskeysockets/baileys';
import { holdsSpot, type DatabaseManager, type Participant } from './Database.js';
import { renderMessage, t, type Locale, type MessageTemplates } from './i18n.js';
import { offerButtons, parseButtonId, privateMenu, sendText, eventButtons, type Button, type ButtonTap, type OutgoingText } from './buttons.js';
import { CommandParser } from './CommandParser.js';
import { commandSpec } from './commandSpecs.js';
import type { EventService, ServiceResult } from './EventService.js';
import { formatPeriod, localToUtc, formatEventDate, formatCountdown, formatOffset, parseOffsetToMinutes, parsePeriodToDays, parsePositiveInt, parseGroupSize, formatGroups } from './formatters.js';
import { buildLeaderboard, buildMedalBoard, formatMedalCount, rankMarker, STATS_TOP, type LeaderboardRow, type MedalBoardRow } from './stats.js';
import { pairArgsWithMentions } from './results.js';
import { collectMemberJids, findParticipant, rememberMemberName, resolveMemberName } from './memberNames.js';

/** One @mention, paired with the display name the sender's client wrote for it. */
interface Mention {
  jid: string;
  isolateName: string | undefined;
}

export class CommandHandler {
  constructor(
    private eventService: EventService,
    private db: DatabaseManager,
    private contactNames: Map<string, string> = new Map()
  ) {}

  async handleCommand(msg: WAMessage, sock: WASocket) {
    try {
      if (!msg.key) return;
      const chatId = msg.key.remoteJid;
      if (!chatId) return;
      // Outside groups the bot only answers the buttons of its private menu.
      if (!chatId.endsWith('@g.us')) return await this.handlePrivateTap(msg, chatId, sock);


      let senderId = msg.key.participant;
      if (msg.key.fromMe) {
        senderId = sock.user?.id;
      }
      if (!senderId) return;

      senderId = jidNormalizedUser(senderId);
      this.rememberName(msg, senderId);
      const userName: string = msg.pushName || senderId.split('@')[0] || 'Unknown';

      const tap = parseButtonId(getInteractiveResponse(msg)?.id);
      if (tap) return await this.handleTap(msg, chatId, senderId, userName, tap, sock);

      const body = (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').trim();
      const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
      const mentionedJids = (contextInfo?.mentionedJid ?? []).map(jidNormalizedUser);
      const quotedAuthor = contextInfo?.participant ? jidNormalizedUser(contextInfo.participant) : undefined;

      // Ordinary chatter leaves before any parsing: a group sees far more of it
      // than commands, and this bot is built to stay small.
      const couldBeCommand = body.startsWith('!') || mentionedJids.length > 0 || !!quotedAuthor;
      if (!couldBeCommand) return;

      const botJids = collectBotJids(sock);
      const parsed = CommandParser.parse(body, { botJids, mentionedJids, quotedAuthor });

      if (parsed.unknown) {
        const unknownLocale = this.db.getLocale(chatId);
        return await this.safeReply(msg, chatId, sock, t(unknownLocale, 'unknownCommand', parsed.unknown.typed, parsed.unknown.suggestion));
      }

      const { action, args } = parsed;
      if (!action) return;

      const locale = this.db.getLocale(chatId);
      // The bot's own mention addresses it; it is never a target of a command.
      const mentions = collectMentions(msg, mentionedJids, botJids);

      const spec = commandSpec(action);
      if (spec) {
        const typed = spec.mentionDriven && mentions.length > 0 ? [] : args;
        if (typed.length > spec.maxArgs) {
          const extra = typed.slice(spec.maxArgs).join(' ');
          return await this.safeReply(msg, chatId, sock, t(locale, 'unexpectedArgs', extra, t(locale, spec.usageKey)));
        }
      }

      switch (action) {
        case 'create':
          await this.handleCreate(msg, chatId, senderId, args, sock, locale);
          break;
        case 'join':
          await this.handleJoin(msg, chatId, senderId, userName, sock, locale, false);
          break;
        case 'waitlist':
          await this.handleJoin(msg, chatId, senderId, userName, sock, locale, true);
          break;
        case 'leave':
          await this.handleLeave(msg, chatId, senderId, args, mentions, sock, locale);
          break;
        case 'status':
          await this.handleStatus(msg, chatId, sock, locale);
          break;
        case 'stats':
          await this.handleStats(msg, chatId, senderId, sock, locale);
          break;
        case 'result':
          await this.handleResult(msg, chatId, senderId, args, mentions, sock, locale);
          break;
        case 'medals':
          await this.handleMedals(msg, chatId, senderId, sock, locale);
          break;
        case 'cancel':
          await this.handleCancel(msg, chatId, senderId, sock, locale);
          break;
        case 'conclude':
          await this.handleConclude(msg, chatId, senderId, sock, locale);
          break;
        case 'resize':
          await this.handleResize(msg, chatId, senderId, args, sock, locale);
          break;
        case 'rename':
          await this.handleRename(msg, chatId, senderId, args, sock, locale);
          break;
        case 'invite':
          await this.handleInvite(msg, chatId, senderId, userName, args, mentions, sock, locale);
          break;
        case 'lang':
          await this.handleLang(msg, chatId, senderId, args, sock, locale);
          break;
        case 'groups':
          await this.handleGroups(msg, chatId, senderId, args, sock, locale);
          break;
        case 'reschedule':
          await this.handleReschedule(msg, chatId, senderId, args, sock, locale);
          break;
        case 'repeat':
          await this.handleRepeat(msg, chatId, senderId, args, sock, locale);
          break;
        case 'autorepeat':
          await this.handleAutoRepeat(msg, chatId, senderId, args, sock, locale);
          break;
        case 'autogroup':
          await this.handleAutoGroup(msg, chatId, senderId, args, sock, locale);
          break;
        case 'reminders':
          await this.handleReminders(msg, chatId, senderId, args, sock, locale);
          break;
        case 'help':
          await this.safeReply(msg, chatId, sock, t(locale, 'helpMessage'));
          break;
        default:
          break;
      }
    } catch (err) {
      console.error('Error in handleCommand:', err);
    }
  }

  /**
   * Runs the command a button stands for. The private menu opens even in a
   * group taken out of BUTTON_CHATS, so the buttons already in its history keep working.
   */
  private async handleTap(msg: WAMessage, chatId: string, userId: string, userName: string, tap: ButtonTap, sock: WASocket) {
    console.log(`Button tapped: ${tap.action} on event ${tap.eventId}`);
    const locale = this.db.getLocale(chatId);
    if (this.db.getActiveEvent(chatId)?.id !== tap.eventId) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'buttonStale'));
    }

    if (tap.action === 'menu') {
      try {
        const groupName = await this.groupName(chatId, sock);
        return await this.sendMenu(userId, tap.eventId, userId, sock, groupName);
      } catch (err) {
        console.warn('Could not send the private menu:', err);
        return await this.safeReply(msg, chatId, sock, t(locale, 'menuNotSent'));
      }
    }
    // Leaving is only offered in private, where a stray tap costs two.
    if (tap.action === 'leave') return;

    // Anyone in the group can tap an offer. Without this check, a confirmed
    // player tapping someone else's "Decline" would give up their own spot.
    const isOffer = tap.action !== 'join';
    if (isOffer && this.db.getParticipant(tap.eventId, userId)?.status !== 'pending_promotion') {
      return await this.safeReply(msg, chatId, sock, t(locale, 'buttonNotYours'));
    }

    if (tap.action === 'decline') {
      return await this.replyToWithdrawal(msg, chatId, sock, locale, this.eventService.leaveEvent(chatId, userId));
    }
    await this.handleJoin(msg, chatId, userId, userName, sock, locale, false);
  }

  /**
   * Runs a button tapped in the private menu. The event it names says which
   * group it acts on, and the change is announced there like the typed command.
   * The id comes from the sender's client, so only members of that group count,
   * and only for what their menu offers right now.
   */
  private async handlePrivateTap(msg: WAMessage, privateChatId: string, sock: WASocket) {
    const tap = parseButtonId(getInteractiveResponse(msg)?.id);
    if (!tap || tap.action === 'menu') return;

    // The bot's own account only taps in the chat with itself.
    const botJids = collectBotJids(sock);
    if (msg.key.fromMe && !botJids.includes(jidNormalizedUser(privateChatId))) return;
    const senderIds = msg.key.fromMe
      ? botJids
      : [privateChatId, msg.key.remoteJidAlt].filter((id): id is string => !!id).map(jidNormalizedUser);

    const event = this.db.getEvent(tap.eventId);
    if (!event) return;
    const groupId = event.chat_id;
    const { participants, subject } = await sock.groupMetadata(groupId);
    const member = senderIds.map(id => findParticipant(participants, id)).find(p => !!p);
    if (!member) return;

    // A private chat may know someone by another id than the group does.
    const ids = [...new Set((await Promise.all(senderIds.map(id => collectMemberJids(id, member, sock)))).flat())];
    const userId = ids.find(id => this.db.getParticipant(event.id, id)) ?? jidNormalizedUser(member.id);
    console.log(`Private button tapped: ${tap.action} on event ${tap.eventId}`);
    const locale = this.db.getLocale(groupId);

    if (this.db.getActiveEvent(groupId)?.id !== event.id) {
      const notice = t(locale, 'menuStale');
      return await this.safeReply(msg, privateChatId, sock, subject ? `${t(locale, 'menuGroup', subject)}\n${notice}` : notice);
    }

    const offered = privateMenu(this.db, event, userId, locale).buttons.map(b => parseButtonId(b.id)!.action);
    // A menu from before the person's situation changed just gets a fresh one.
    if (offered.includes(tap.action)) {
      if (tap.action === 'leave' || tap.action === 'decline') {
        await this.replyToWithdrawal(msg, groupId, sock, locale, this.eventService.leaveEvent(groupId, userId));
      } else {
        const name = msg.pushName || resolveMemberName(ids, member, this.contactNames, undefined);
        await this.handleJoin(msg, groupId, userId, name, sock, locale, false);
      }
    }
    await this.sendMenu(privateChatId, event.id, userId, sock, subject);
  }

  /** The group's title, or nothing: a menu without it beats no menu. */
  private async groupName(groupId: string, sock: WASocket): Promise<string | undefined> {
    try {
      return (await sock.groupMetadata(groupId))?.subject;
    } catch (err) {
      console.warn(`Could not read the name of ${groupId}:`, err);
      return undefined;
    }
  }

  private async sendMenu(privateChatId: string, eventId: number, userId: string, sock: WASocket, groupName?: string) {
    const event = this.db.getEvent(eventId)!;
    const menu = privateMenu(this.db, event, userId, this.db.getLocale(event.chat_id), groupName);
    await sendText(sock, privateChatId, menu);
  }

  private async isAdmin(chatId: string, userId: string, sock: WASocket): Promise<boolean> {
    if (!chatId.endsWith('@g.us')) return true;
    try {
      const metadata = await sock.groupMetadata(chatId);
      const participant = findParticipant(metadata.participants, userId);
      return !!(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
    } catch (err) {
      // Denying is the safe default, but without a trace a failed lookup looks
      // exactly like "not an admin" to whoever is debugging it.
      console.warn(`Could not read the admins of ${chatId}; treating ${userId} as a non-admin:`, err);
      return false;
    }
  }

  /** Replies "admin only" and returns false when the sender is not a group admin. */
  private async ensureAdmin(msg: WAMessage, chatId: string, userId: string, sock: WASocket, locale: Locale): Promise<boolean> {
    if (await this.isAdmin(chatId, userId, sock)) return true;
    await this.safeReply(msg, chatId, sock, t(locale, 'adminOnly'));
    return false;
  }

  private async handleLang(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const newLang = args[0]?.toLowerCase();
    if (!newLang || (newLang !== 'en' && newLang !== 'es')) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'langUsage'));
    }
    this.db.setLocale(chatId, newLang as Locale);
    await this.safeReply(msg, chatId, sock, t(newLang as Locale, 'langChanged', newLang));
  }

  private async handleCreate(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const title = (args[0] ?? '').trim().substring(0, 100);
    const slots = parsePositiveInt(args[1]);
    if (!title || slots === null) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'createUsage'));
    }

    // Optional: YYYY-MM-DD HH:MM TZ
    let eventAt: string | undefined;
    let timezone: string | undefined;

    if (args[2] && /^\d{4}-\d{2}-\d{2}$/.test(args[2])) {
      const dateStr = args[2]!;
      const timeStr = args[3] ?? '00:00';
      const tz = args[4];
      if (!tz) {
        return await this.safeReply(msg, chatId, sock, t(locale, 'createUsage'));
      }
      const utc = localToUtc(dateStr, timeStr, tz);
      if (!utc) {
        return await this.safeReply(msg, chatId, sock, t(locale, 'createUsage'));
      }
      eventAt = utc;
      timezone = tz;
    }

    const result = this.eventService.createEvent(chatId, title, slots, userId, eventAt, timezone);
    // Render with the locale the service used, not the snapshot taken before
    // the admin lookup awaited, so the whole reply is in one language.
    await this.replyWithSignUp(msg, chatId, sock, result, locale);
  }

  private async handleReschedule(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const dateStr = args[0];
    const timeStr = args[1];
    const tz = args[2];
    if (!dateStr || !timeStr || !tz || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'rescheduleUsage'));
    }
    const utc = localToUtc(dateStr, timeStr, tz);
    if (!utc) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'rescheduleUsage'));
    }

    const result = this.eventService.rescheduleEvent(chatId, utc, tz);
    await this.replyResult(msg, chatId, sock, result, locale);
  }

  private async handleRepeat(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const days = parsePeriodToDays(args[0] ?? '1w');
    if (days === null) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'repeatUsage'));
    }
    const result = this.eventService.repeatEvent(chatId, userId, days);
    await this.replyWithSignUp(msg, chatId, sock, result, locale);
  }

  private async handleAutoRepeat(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    const value = args[0]?.toLowerCase();
    if (value === undefined) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'autoRepeatStatus', this.autoRepeatPeriod(chatId, locale)));
    }
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    if (value === 'off') {
      this.db.setAutoRepeatDays(chatId, null);
      return await this.safeReply(msg, chatId, sock, t(locale, 'autoRepeatOff'));
    }
    const days = parsePeriodToDays(value);
    if (days === null) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'autoRepeatUsage'));
    }
    this.db.setAutoRepeatDays(chatId, days);
    await this.safeReply(msg, chatId, sock, t(locale, 'autoRepeatOn', formatPeriod(days, locale)));
  }

  private autoRepeatPeriod(chatId: string, locale: Locale): string | null {
    const days = this.db.getAutoRepeatDays(chatId);
    return days === null ? null : formatPeriod(days, locale);
  }

  private async handleAutoGroup(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    const value = args[0]?.toLowerCase();
    if (value === undefined) {
      const minutes = this.db.getAutoGroupOffsetMin(chatId);
      const offset = minutes === null ? null : formatOffset(minutes);
      return await this.safeReply(msg, chatId, sock, t(locale, 'autoGroupStatus', offset, this.db.getGroupSize(chatId)));
    }
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    if (value === 'off') {
      if (args[1] !== undefined) return await this.safeReply(msg, chatId, sock, t(locale, 'autoGroupUsage'));
      this.db.setAutoGroupOffsetMin(chatId, null);
      return await this.safeReply(msg, chatId, sock, t(locale, 'autoGroupOff'));
    }
    const minutes = parseOffsetToMinutes(value);
    const size = args[1] === undefined ? this.db.getGroupSize(chatId) : parseGroupSize(args[1]);
    if (minutes === null || minutes <= 0 || size === null) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'autoGroupUsage'));
    }
    this.db.setAutoGroupOffsetMin(chatId, minutes);
    if (args[1] !== undefined) this.db.setGroupSize(chatId, size);
    await this.safeReply(msg, chatId, sock, t(locale, 'autoGroupOn', formatOffset(minutes), size));
  }

  private async handleReminders(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const val = args[0]?.toLowerCase();
    if (val !== 'on' && val !== 'off') {
      return await this.safeReply(msg, chatId, sock, t(locale, 'remindersUsage'));
    }
    this.db.setRemindersEnabled(chatId, val === 'on');
    await this.safeReply(msg, chatId, sock, t(locale, val === 'on' ? 'remindersOn' : 'remindersOff'));
  }

  private async handleJoin(msg: WAMessage, chatId: string, userId: string, userName: string, sock: WASocket, locale: Locale, forceWaitlist: boolean) {
    await this.executeJoin(msg, chatId, userId, userName, sock, locale, forceWaitlist);
  }

  private async executeJoin(msg: WAMessage, chatId: string, targetUserId: string, targetUserName: string, sock: WASocket, locale: Locale, forceWaitlist: boolean) {
    const result = this.eventService.joinEvent(chatId, targetUserId, targetUserName, forceWaitlist);
    const replyLocale = result.locale ?? locale;
    if (!result.success && result.messageKey === 'noActiveEvent') {
      return await this.safeReply(msg, chatId, sock, t(replyLocale, 'noActiveEvent'));
    }

    if (result.showStatus) {
      await this.handleStatus(msg, chatId, sock, replyLocale);
    } else {
      await this.replyResult(msg, chatId, sock, result, locale);
    }

    if (result.cheer) {
      await this.sendCheer(chatId, sock, replyLocale, result.cheer.messageKey, result.cheer.params, result.cheer.mentions);
    }

    if (result.groupsUpdated) {
      const event = this.db.getActiveEvent(chatId);
      if (event) {
        const groupSize = this.db.getGroupSize(chatId);
        const groups = this.eventService.makeGroups(event.id, groupSize);
        const text = formatGroups(groups, groupSize, locale, t);
        if (text) {
          await this.safeReply(msg, chatId, sock, text);
          // These teams replace an automatic draw still waiting to be sent.
          this.db.clearPendingDraw(event.id);
        }
      }
    }
  }

  private async handleInvite(msg: WAMessage, chatId: string, userId: string, userName: string, args: string[], mentions: Mention[], sock: WASocket, locale: Locale) {
    if (mentions.length > 0) {
      for (const member of await this.resolveMentions(chatId, mentions, sock)) {
        await this.executeJoin(msg, chatId, member.jid, member.name, sock, locale, false);
      }
      return;
    }

    const guestName = (args[0] ?? '').trim().substring(0, 50);
    if (!guestName) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'inviteUsage'));
    }

    const result = this.eventService.inviteGuest(chatId, userId, userName, guestName);

    if (result.showStatus) {
      await this.handleStatus(msg, chatId, sock, locale);
    } else {
      await this.replyResult(msg, chatId, sock, result, locale);
    }
  }

  /**
   * Resolves @mentions to every id each member is known by plus their best
   * display name, fetching group metadata once for the whole batch.
   */
  private async resolveMentions(chatId: string, mentions: Mention[], sock: WASocket): Promise<Array<{ jid: string; jids: string[]; name: string }>> {
    const metadata = await sock.groupMetadata(chatId);
    const resolved: Array<{ jid: string; jids: string[]; name: string }> = [];

    for (const mention of mentions) {
      const participant = findParticipant(metadata.participants, mention.jid);
      const jids = await collectMemberJids(mention.jid, participant, sock);
      const name = resolveMemberName(jids, participant, this.contactNames, mention.isolateName);
      resolved.push({ jid: mention.jid, jids, name });
    }

    return resolved;
  }

  /**
   * Remembers the sender's public WhatsApp name under every id they use, so a
   * later @mention invite can name them the same way !join would.
   */
  private rememberName(msg: WAMessage, senderId: string): void {
    if (!msg.pushName) return;
    rememberMemberName(this.contactNames, this.db, senderId, msg.pushName);
    const altId = msg.key?.participantAlt;
    if (altId) rememberMemberName(this.contactNames, this.db, jidNormalizedUser(altId), msg.pushName);
  }

  /**
   * Withdraws someone from the event. The target is whoever the message names:
   * nobody (the sender), a !status number, an @mention, or a name.
   *
   * A name that matches nobody is reported, never treated as "no target": the
   * silent fallback to self-withdrawal is what made "!leave Juanlu" remove the
   * person who typed it.
   */
  private async handleLeave(msg: WAMessage, chatId: string, userId: string, args: string[], mentions: Mention[], sock: WASocket, locale: Locale) {
    const target = args[0];
    if (target === undefined && mentions.length === 0) {
      return await this.replyToWithdrawal(msg, chatId, sock, locale, this.eventService.leaveEvent(chatId, userId));
    }

    const isAdmin = await this.isAdmin(chatId, userId, sock);

    if (mentions.length > 0) {
      for (const member of await this.resolveMentions(chatId, mentions, sock)) {
        const result = this.eventService.leaveByUserIds(chatId, userId, isAdmin, member.jids, member.name);
        await this.replyToWithdrawal(msg, chatId, sock, locale, result);
      }
      return;
    }

    // All digits means a !status number, even an out-of-range one: reporting a
    // bad number beats searching for a participant named "99".
    const result = /^\d+$/.test(target!.trim())
      ? this.eventService.leaveByIndex(chatId, userId, isAdmin, Number(target!.trim()))
      : this.eventService.leaveByName(chatId, userId, isAdmin, target!);
    await this.replyToWithdrawal(msg, chatId, sock, locale, result);
  }

  private async replyToWithdrawal(msg: WAMessage, chatId: string, sock: WASocket, locale: Locale, result: ServiceResult) {
    if (!result.success) {
      if (result.messageKey) {
        await this.replyResult(msg, chatId, sock, result, locale);
      }
      return;
    }

    if (result.promotion) {
      const p = result.promotion;
      await this.sendAside(chatId, sock, t(locale, 'slotOpened', p.userId.split('@')[0] ?? '', p.eventTitle), [p.userId], offerButtons(p.eventId, locale));
    }

    if (result.showStatus) {
      await this.handleStatus(msg, chatId, sock, locale);
    } else {
      const options: { mentions?: string[] } = {};
      if (result.mentions) options.mentions = result.mentions;
      await this.replyResult(msg, chatId, sock, result, locale, options);
    }

    if (result.streakLoss) {
      const loss = result.streakLoss;
      await this.sendCheer(chatId, sock, locale, 'streakLost', [loss.userId.split('@')[0] ?? '', loss.streak], [loss.userId]);
    }
  }

  /**
   * Sends a follow-up message that is not the command's own answer: a cheer, a
   * freed-slot call, a bulk promotion.
   *
   * The command it follows has already been committed to the database, so a
   * failure here is logged and swallowed rather than allowed to abort the rest
   * of the reply — losing the aside is bad, losing the !status that comes after
   * it is worse.
   */
  private async sendAside(chatId: string, sock: WASocket, text: string, mentions: string[], buttons?: Button[]) {
    try {
      await sendText(sock, chatId, { text, mentions, buttons });
    } catch (err) {
      console.error('Failed to send follow-up message:', err);
    }
  }

  private async sendCheer(chatId: string, sock: WASocket, locale: Locale, messageKey: keyof MessageTemplates, params: unknown[], mentions: string[]) {
    await this.sendAside(chatId, sock, renderMessage(locale, messageKey, params), mentions);
  }

  private async handleRename(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const newTitle = (args[0] ?? '').trim().substring(0, 100);
    if (!newTitle) return await this.safeReply(msg, chatId, sock, t(locale, 'renameUsage'));
    const result = this.eventService.renameEvent(chatId, newTitle);
    await this.replyResult(msg, chatId, sock, result, locale);
  }

  private async handleResize(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const newSlots = parsePositiveInt(args[0]);
    if (newSlots === null) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'resizeUsage'));
    }
    const result = this.eventService.resizeEvent(chatId, newSlots);
    await this.replyResult(msg, chatId, sock, result, locale);
    if (result.promotions && result.promotions.length > 0) {
      const mentions = result.promotions.map(p => p.userId);
      const names = result.promotions.map(p => `@${p.userId.split('@')[0]}`).join(', ');
      const event = this.db.getActiveEvent(chatId);
      await this.sendAside(chatId, sock, t(locale, 'bulkPromoted', names, event?.title ?? ''), mentions);
    }
    if (result.showStatus) await this.handleStatus(msg, chatId, sock, locale);
  }

  private async handleCancel(msg: WAMessage, chatId: string, userId: string, sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const result = this.eventService.cancelEvent(chatId);
    await this.replyResult(msg, chatId, sock, result, locale);
  }

  private async handleConclude(msg: WAMessage, chatId: string, userId: string, sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;
    const result = this.eventService.concludeEvent(chatId);
    await this.replyResult(msg, chatId, sock, result, locale);
  }

  private async handleGroups(msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;

    const event = this.db.getActiveEvent(chatId);
    if (!event) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'noActiveEvent'));
    }

    let membersPerGroup = this.db.getGroupSize(chatId);
    if (args[0]) {
      const parsed = parseGroupSize(args[0]);
      if (parsed === null) {
        return await this.safeReply(msg, chatId, sock, t(locale, 'groupsInvalidSize'));
      }
      membersPerGroup = parsed;
    }

    const groups = this.eventService.makeGroups(event.id, membersPerGroup);
    const text = formatGroups(groups, membersPerGroup, locale, t);
    if (!text) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'groupsNotEnough'));
    }
    await this.safeReply(msg, chatId, sock, text);
    // These teams replace an automatic draw still waiting to be sent.
    this.db.clearPendingDraw(event.id);
  }

  async handleStatus(msg: WAMessage, chatId: string, sock: WASocket, locale: Locale) {
    const result = this.eventService.getStatus(chatId);
    if (!result.success) {
      return await this.replyResult(msg, chatId, sock, result, locale);
    }
    const data = result.data!;
    const joined = data.participants.filter(p => holdsSpot(p.status));
    const waitlisted = data.participants.filter(p => p.status === 'waitlisted');

    let text = `${t(locale, 'statusHeader', data.title)}\n`;
    text += `${t(locale, 'statusSlots', joined.length, data.slots)}\n`;

    if (data.event_at && data.timezone) {
      const dateStr = formatEventDate(data.event_at, data.timezone, locale);
      text += `${t(locale, 'statusEventDate', dateStr)}\n`;
      const msUntil = Date.parse(data.event_at) - Date.now();
      if (msUntil > 60_000) {
        text += `${t(locale, 'statusCountdown', formatCountdown(msUntil))}\n`;
      } else if (msUntil > 0) {
        text += `${t(locale, 'statusCountdownSoon')}\n`;
      }
    }

    text += `\n${t(locale, 'statusParticipants')}\n`;
    const displayName = (p: Participant) =>
      p.invited_by ? t(locale, 'statusGuest', p.user_name, p.invited_by_name || 'Admin') : p.user_name;
    joined.forEach((p, i) => {
      text += `${i + 1}. ${displayName(p)} ${p.status === 'pending_promotion' ? t(locale, 'statusPendingTag') : ''}\n`;
    });
    if (waitlisted.length > 0) {
      text += `\n${t(locale, 'statusWaitlist')}\n`;
      waitlisted.forEach((p, i) => {
        text += `${i + 1}. ${displayName(p)}\n`;
      });
    }
    await this.safeReply(msg, chatId, sock, text, { buttons: eventButtons(this.db, chatId, locale) });
  }

  async handleStats(msg: WAMessage, chatId: string, senderId: string, sock: WASocket, locale: Locale) {
    const { events, attendance } = this.db.getAttendanceStats(chatId);
    const board = buildLeaderboard(events, attendance);
    if (board.rows.length === 0) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'statsEmpty'));
    }

    const nameOf = (row: LeaderboardRow) => this.contactNames.get(row.userId) ?? row.userName;
    const medalsByUser = new Map(buildMedalBoard(this.db.getChatMedals(chatId).medals).map(m => [m.userId, m]));
    const withMedals = (line: string, userId: string) => {
      const medals = medalsByUser.get(userId);
      const count = medals ? formatMedalCount(medals.gold, medals.silver) : '';
      return count ? `${line} · ${count}` : line;
    };
    const lines = [t(locale, 'statsHeader', board.totalEvents), ''];
    for (const row of board.rows.slice(0, STATS_TOP)) {
      lines.push(withMedals(t(locale, 'statsRow', rankMarker(row.rank), nameOf(row), row.attended, board.totalEvents, row.currentStreak), row.userId));
    }

    // The asker's own place, when they attended but did not make the list.
    const own = board.rows.findIndex(row => row.userId === senderId);
    if (own >= STATS_TOP) {
      const row = board.rows[own]!;
      lines.push('', withMedals(t(locale, 'statsYou', row.rank, row.attended, board.totalEvents, row.currentStreak), row.userId));
    }

    await this.safeReply(msg, chatId, sock, lines.join('\n'));
  }

  /**
   * Without names, shows the last pool's result to anyone. With names, records
   * it: admins only, like every command that changes the group's records.
   */
  private async handleResult(msg: WAMessage, chatId: string, userId: string, args: string[], mentions: Mention[], sock: WASocket, locale: Locale) {
    if (args.length === 0) {
      return await this.replyResult(msg, chatId, sock, this.eventService.getResult(chatId), locale);
    }
    if (!(await this.ensureAdmin(msg, chatId, userId, sock, locale))) return;

    const resolved = mentions.length > 0 ? await this.resolveMentions(chatId, mentions, sock) : [];
    const targets = pairArgsWithMentions(args, resolved);
    if (!targets) return await this.safeReply(msg, chatId, sock, t(locale, 'resultMentionMismatch'));
    await this.replyResult(msg, chatId, sock, this.eventService.recordResult(chatId, targets), locale);
  }

  async handleMedals(msg: WAMessage, chatId: string, senderId: string, sock: WASocket, locale: Locale) {
    const { pools, medals } = this.db.getChatMedals(chatId);
    const board = buildMedalBoard(medals);
    if (board.length === 0) {
      return await this.safeReply(msg, chatId, sock, t(locale, 'medalsEmpty'));
    }

    const nameOf = (row: MedalBoardRow) => this.contactNames.get(row.userId) ?? row.userName;
    const lines = [t(locale, 'medalsHeader', pools), ''];
    for (const row of board.slice(0, STATS_TOP)) {
      lines.push(t(locale, 'medalsRow', rankMarker(row.rank), nameOf(row), formatMedalCount(row.gold, row.silver)));
    }

    // The asker's own place, when they have a medal but did not make the list.
    const own = board.findIndex(row => row.userId === senderId);
    if (own >= STATS_TOP) {
      const row = board[own]!;
      lines.push('', t(locale, 'medalsYou', row.rank, formatMedalCount(row.gold, row.silver)));
    }

    await this.safeReply(msg, chatId, sock, lines.join('\n'));
  }

  /** Replies with a service result's message, in the language the service resolved for the chat. */
  private async replyResult(msg: WAMessage, chatId: string, sock: WASocket, result: ServiceResult, locale: Locale, options: Omit<OutgoingText, 'text'> = {}) {
    await this.safeReply(msg, chatId, sock, renderMessage(result.locale ?? locale, result.messageKey, result.params), options);
  }

  /** Replies to a command that opens an event, adding the sign-up button when it did. */
  private async replyWithSignUp(msg: WAMessage, chatId: string, sock: WASocket, result: ServiceResult, locale: Locale) {
    const buttons = result.success ? eventButtons(this.db, chatId, result.locale ?? locale) : [];
    await this.replyResult(msg, chatId, sock, result, locale, { buttons });
  }

  private async safeReply(msg: WAMessage, chatId: string, sock: WASocket, text: string, options: Omit<OutgoingText, 'text'> = {}) {
    // A tap in private is answered in its group, where there is nothing to quote.
    const quote = msg.key.remoteJid === chatId ? { quoted: msg } : undefined;
    try {
      await sendText(sock, chatId, { text, ...options }, quote);
    } catch (err: any) {
      await sendText(sock, chatId, { text, mentions: options.mentions });
    }
  }
}

/** Every id the bot answers to, so it can tell when a message addresses it. */
function collectBotJids(sock: WASocket): string[] {
  const ids = [sock.user?.id, sock.user?.lid].filter((id): id is string => !!id);
  return [...new Set(ids.map(jidNormalizedUser))];
}

/**
 * Pairs each @mention with the display name the sender's client wrote for it,
 * then drops the bot's own mention — addressing the bot is not a request to
 * sign it up or remove it.
 *
 * The pairing happens before the filtering because the two lists are only
 * aligned by position: removing from one alone shifts every later name.
 */
function collectMentions(msg: WAMessage, mentionedJids: string[], botJids: string[]): Mention[] {
  const text = msg.message?.extendedTextMessage?.text ?? '';
  const isolateNames = [...text.matchAll(/⁨([^⁩]+)⁩/g)].map(m => m[1]!);

  return mentionedJids
    .map((jid, i) => ({ jid, isolateName: isolateNames[i] }))
    .filter(mention => !botJids.includes(mention.jid));
}
