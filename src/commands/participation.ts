import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { holdsSpot, type Participant } from '../Database.js';
import { t, type Locale } from '../i18n.js';
import { offerButtons, eventButtons } from '../buttons.js';
import { formatEventDate, formatCountdown, formatGroups } from '../formatters.js';
import type { ServiceResult } from '../EventService.js';
import { isAdmin, replyResult, safeReply, sendAside, sendCheer } from './replies.js';
import { resolveMentions, type Mention } from './mentions.js';
import { listedName } from '../memberNames.js';
import type { Deps } from './deps.js';

export async function handleJoin(deps: Deps, msg: WAMessage, chatId: string, targetUserId: string, targetUserName: string, sock: WASocket, locale: Locale, forceWaitlist: boolean) {
  const result = deps.eventService.joinEvent(chatId, targetUserId, targetUserName, forceWaitlist);
  const replyLocale = result.locale ?? locale;
  if (!result.success && result.messageKey === 'noActiveEvent') {
    return await safeReply(msg, chatId, sock, t(replyLocale, 'noActiveEvent'));
  }

  if (result.showStatus) {
    await handleStatus(deps, msg, chatId, sock, replyLocale);
  } else {
    await replyResult(msg, chatId, sock, result, locale);
  }

  if (result.cheer) {
    await sendCheer(chatId, sock, replyLocale, result.cheer.messageKey, result.cheer.params, result.cheer.mentions);
  }

  if (result.groupsUpdated) {
    const event = deps.db.getActiveEvent(chatId);
    if (event) {
      const groupSize = deps.db.getGroupSize(chatId);
      const groups = deps.eventService.makeGroups(event.id, groupSize);
      const text = formatGroups(groups, groupSize, locale, t);
      if (text) {
        await safeReply(msg, chatId, sock, text);
        // These teams replace an automatic draw still waiting to be sent.
        deps.db.clearPendingDraw(event.id);
      }
    }
  }
}

export async function handleInvite(deps: Deps, msg: WAMessage, chatId: string, userId: string, userName: string, args: string[], mentions: Mention[], sock: WASocket, locale: Locale) {
  if (mentions.length > 0) {
    for (const member of await resolveMentions(deps, chatId, mentions, sock)) {
      await handleJoin(deps, msg, chatId, member.jid, member.name, sock, locale, false);
    }
    return;
  }

  const guestName = (args[0] ?? '').trim().substring(0, 50);
  if (!guestName) {
    return await safeReply(msg, chatId, sock, t(locale, 'inviteUsage'));
  }

  const result = deps.eventService.inviteGuest(chatId, userId, userName, guestName);

  if (result.showStatus) {
    await handleStatus(deps, msg, chatId, sock, locale);
  } else {
    await replyResult(msg, chatId, sock, result, locale);
  }
}

/**
 * Withdraws someone from the event. The target is whoever the message names:
 * nobody (the sender), a !status number, an @mention, or a name.
 *
 * A name that matches nobody is reported, never treated as "no target": the
 * silent fallback to self-withdrawal is what made "!leave Juanlu" remove the
 * person who typed it.
 */
export async function handleLeave(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], mentions: Mention[], sock: WASocket, locale: Locale) {
  const target = args[0];
  if (target === undefined && mentions.length === 0) {
    return await replyToWithdrawal(deps, msg, chatId, sock, locale, deps.eventService.leaveEvent(chatId, userId));
  }

  const admin = await isAdmin(chatId, userId, sock);

  if (mentions.length > 0) {
    for (const member of await resolveMentions(deps, chatId, mentions, sock)) {
      const result = deps.eventService.leaveByUserIds(chatId, userId, admin, member.jids, member.name);
      await replyToWithdrawal(deps, msg, chatId, sock, locale, result);
    }
    return;
  }

  // All digits means a !status number, even an out-of-range one: reporting a
  // bad number beats searching for a participant named "99".
  const result = /^\d+$/.test(target!.trim())
    ? deps.eventService.leaveByIndex(chatId, userId, admin, Number(target!.trim()))
    : deps.eventService.leaveByName(chatId, userId, admin, target!);
  await replyToWithdrawal(deps, msg, chatId, sock, locale, result);
}

export async function replyToWithdrawal(deps: Deps, msg: WAMessage, chatId: string, sock: WASocket, locale: Locale, result: ServiceResult) {
  if (!result.success) {
    if (result.messageKey) {
      await replyResult(msg, chatId, sock, result, locale);
    }
    return;
  }

  if (result.promotion) {
    const p = result.promotion;
    await sendAside(chatId, sock, t(locale, 'slotOpened', p.userId.split('@')[0] ?? '', p.eventTitle), [p.userId], offerButtons(p.eventId, locale));
  }

  if (result.showStatus) {
    await handleStatus(deps, msg, chatId, sock, locale);
  } else {
    const options: { mentions?: string[] } = {};
    if (result.mentions) options.mentions = result.mentions;
    await replyResult(msg, chatId, sock, result, locale, options);
  }

  if (result.streakLoss) {
    const loss = result.streakLoss;
    await sendCheer(chatId, sock, locale, 'streakLost', [loss.userId.split('@')[0] ?? '', loss.streak], [loss.userId]);
  }
}

export async function handleStatus(deps: Deps, msg: WAMessage, chatId: string, sock: WASocket, locale: Locale) {
  const result = deps.eventService.getStatus(chatId);
  if (!result.success) {
    return await replyResult(msg, chatId, sock, result, locale);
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
  const mentions: string[] = [];
  const displayName = (p: Participant) => {
    // Guests have no WhatsApp account to mention: their name is what was typed.
    if (p.invited_by) return t(locale, 'statusGuest', p.user_name, p.invited_by_name || 'Admin');
    const { name, mention } = listedName(p.user_id, p.user_name, deps.contactNames);
    if (mention) mentions.push(mention);
    return name;
  };
  joined.forEach((p, i) => {
    text += `${i + 1}. ${displayName(p)} ${p.status === 'pending_promotion' ? t(locale, 'statusPendingTag') : ''}\n`;
  });
  if (waitlisted.length > 0) {
    text += `\n${t(locale, 'statusWaitlist')}\n`;
    waitlisted.forEach((p, i) => {
      text += `${i + 1}. ${displayName(p)}\n`;
    });
  }
  await safeReply(msg, chatId, sock, text, { mentions, buttons: eventButtons(deps.db, chatId, locale) });
}
