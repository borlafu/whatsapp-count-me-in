import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { t, type Locale } from '../i18n.js';
import { localToUtc, parsePeriodToDays, parsePositiveInt, parseGroupSize, formatGroups } from '../formatters.js';
import { ensureAdmin, replyResult, replyWithSignUp, safeReply, sendAside } from './replies.js';
import { handleStatus } from './participation.js';
import type { Deps } from './deps.js';

export async function handleCreate(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const title = (args[0] ?? '').trim().substring(0, 100);
  const slots = parsePositiveInt(args[1]);
  if (!title || slots === null) {
    return await safeReply(msg, chatId, sock, t(locale, 'createUsage'));
  }

  // Optional: YYYY-MM-DD HH:MM TZ
  let eventAt: string | undefined;
  let timezone: string | undefined;

  if (args[2] && /^\d{4}-\d{2}-\d{2}$/.test(args[2])) {
    const dateStr = args[2]!;
    const timeStr = args[3] ?? '00:00';
    const tz = args[4];
    if (!tz) {
      return await safeReply(msg, chatId, sock, t(locale, 'createUsage'));
    }
    const utc = localToUtc(dateStr, timeStr, tz);
    if (!utc) {
      return await safeReply(msg, chatId, sock, t(locale, 'createUsage'));
    }
    eventAt = utc;
    timezone = tz;
  }

  const result = deps.eventService.createEvent(chatId, title, slots, userId, eventAt, timezone);
  // Render with the locale the service used, not the snapshot taken before
  // the admin lookup awaited, so the whole reply is in one language.
  await replyWithSignUp(deps, msg, chatId, sock, result, locale);
}

export async function handleReschedule(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const dateStr = args[0];
  const timeStr = args[1];
  const tz = args[2];
  if (!dateStr || !timeStr || !tz || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return await safeReply(msg, chatId, sock, t(locale, 'rescheduleUsage'));
  }
  const utc = localToUtc(dateStr, timeStr, tz);
  if (!utc) {
    return await safeReply(msg, chatId, sock, t(locale, 'rescheduleUsage'));
  }

  const result = deps.eventService.rescheduleEvent(chatId, utc, tz);
  await replyResult(msg, chatId, sock, result, locale);
}

export async function handleRepeat(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const days = parsePeriodToDays(args[0] ?? '1w');
  if (days === null) {
    return await safeReply(msg, chatId, sock, t(locale, 'repeatUsage'));
  }
  const result = deps.eventService.repeatEvent(chatId, userId, days);
  await replyWithSignUp(deps, msg, chatId, sock, result, locale);
}

export async function handleRename(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const newTitle = (args[0] ?? '').trim().substring(0, 100);
  if (!newTitle) return await safeReply(msg, chatId, sock, t(locale, 'renameUsage'));
  const result = deps.eventService.renameEvent(chatId, newTitle);
  await replyResult(msg, chatId, sock, result, locale);
}

export async function handleResize(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const newSlots = parsePositiveInt(args[0]);
  if (newSlots === null) {
    return await safeReply(msg, chatId, sock, t(locale, 'resizeUsage'));
  }
  const result = deps.eventService.resizeEvent(chatId, newSlots);
  await replyResult(msg, chatId, sock, result, locale);
  if (result.promotions && result.promotions.length > 0) {
    const mentions = result.promotions.map(p => p.userId);
    const names = result.promotions.map(p => `@${p.userId.split('@')[0]}`).join(', ');
    const event = deps.db.getActiveEvent(chatId);
    await sendAside(chatId, sock, t(locale, 'bulkPromoted', names, event?.title ?? ''), mentions);
  }
  if (result.showStatus) await handleStatus(deps, msg, chatId, sock, locale);
}

export async function handleCancel(deps: Deps, msg: WAMessage, chatId: string, userId: string, sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const result = deps.eventService.cancelEvent(chatId);
  await replyResult(msg, chatId, sock, result, locale);
}

export async function handleConclude(deps: Deps, msg: WAMessage, chatId: string, userId: string, sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const result = deps.eventService.concludeEvent(chatId);
  await replyResult(msg, chatId, sock, result, locale);
}

export async function handleGroups(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;

  const event = deps.db.getActiveEvent(chatId);
  if (!event) {
    return await safeReply(msg, chatId, sock, t(locale, 'noActiveEvent'));
  }

  let membersPerGroup = deps.db.getGroupSize(chatId);
  if (args[0]) {
    const parsed = parseGroupSize(args[0]);
    if (parsed === null) {
      return await safeReply(msg, chatId, sock, t(locale, 'groupsInvalidSize'));
    }
    membersPerGroup = parsed;
  }

  const groups = deps.eventService.makeGroups(event.id, membersPerGroup);
  const text = formatGroups(groups, membersPerGroup, locale, t);
  if (!text) {
    return await safeReply(msg, chatId, sock, t(locale, 'groupsNotEnough'));
  }
  await safeReply(msg, chatId, sock, text);
  // These teams replace an automatic draw still waiting to be sent.
  deps.db.clearPendingDraw(event.id);
}
