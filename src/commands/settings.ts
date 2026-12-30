import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { t, type Locale } from '../i18n.js';
import { formatPeriod, formatOffset, parseOffsetToMinutes, parsePeriodToDays, parseGroupSize } from '../formatters.js';
import { ensureAdmin, safeReply } from './replies.js';
import type { Deps } from './deps.js';

export async function handleLang(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const newLang = args[0]?.toLowerCase();
  if (!newLang || (newLang !== 'en' && newLang !== 'es')) {
    return await safeReply(msg, chatId, sock, t(locale, 'langUsage'));
  }
  deps.db.setLocale(chatId, newLang as Locale);
  await safeReply(msg, chatId, sock, t(newLang as Locale, 'langChanged', newLang));
}

export async function handleAutoRepeat(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  const value = args[0]?.toLowerCase();
  if (value === undefined) {
    return await safeReply(msg, chatId, sock, t(locale, 'autoRepeatStatus', autoRepeatPeriod(deps, chatId, locale)));
  }
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  if (value === 'off') {
    deps.db.setAutoRepeatDays(chatId, null);
    return await safeReply(msg, chatId, sock, t(locale, 'autoRepeatOff'));
  }
  const days = parsePeriodToDays(value);
  if (days === null) {
    return await safeReply(msg, chatId, sock, t(locale, 'autoRepeatUsage'));
  }
  deps.db.setAutoRepeatDays(chatId, days);
  await safeReply(msg, chatId, sock, t(locale, 'autoRepeatOn', formatPeriod(days, locale)));
}

function autoRepeatPeriod(deps: Deps, chatId: string, locale: Locale): string | null {
  const days = deps.db.getAutoRepeatDays(chatId);
  return days === null ? null : formatPeriod(days, locale);
}

export async function handleAutoGroup(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  const value = args[0]?.toLowerCase();
  if (value === undefined) {
    const minutes = deps.db.getAutoGroupOffsetMin(chatId);
    const offset = minutes === null ? null : formatOffset(minutes);
    return await safeReply(msg, chatId, sock, t(locale, 'autoGroupStatus', offset, deps.db.getGroupSize(chatId)));
  }
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  if (value === 'off') {
    if (args[1] !== undefined) return await safeReply(msg, chatId, sock, t(locale, 'autoGroupUsage'));
    deps.db.setAutoGroupOffsetMin(chatId, null);
    return await safeReply(msg, chatId, sock, t(locale, 'autoGroupOff'));
  }
  const minutes = parseOffsetToMinutes(value);
  const size = args[1] === undefined ? deps.db.getGroupSize(chatId) : parseGroupSize(args[1]);
  if (minutes === null || minutes <= 0 || size === null) {
    return await safeReply(msg, chatId, sock, t(locale, 'autoGroupUsage'));
  }
  deps.db.setAutoGroupOffsetMin(chatId, minutes);
  if (args[1] !== undefined) deps.db.setGroupSize(chatId, size);
  await safeReply(msg, chatId, sock, t(locale, 'autoGroupOn', formatOffset(minutes), size));
}

export async function handleReminders(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], sock: WASocket, locale: Locale) {
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;
  const val = args[0]?.toLowerCase();
  if (val !== 'on' && val !== 'off') {
    return await safeReply(msg, chatId, sock, t(locale, 'remindersUsage'));
  }
  deps.db.setRemindersEnabled(chatId, val === 'on');
  await safeReply(msg, chatId, sock, t(locale, val === 'on' ? 'remindersOn' : 'remindersOff'));
}
