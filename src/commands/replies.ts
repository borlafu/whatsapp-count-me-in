import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { renderMessage, t, type Locale, type MessageTemplates } from '../i18n.js';
import { sendText, eventButtons, type Button, type OutgoingText } from '../buttons.js';
import { findParticipant } from '../memberNames.js';
import type { ServiceResult } from '../EventService.js';
import type { Deps } from './deps.js';

export async function safeReply(msg: WAMessage, chatId: string, sock: WASocket, text: string, options: Omit<OutgoingText, 'text'> = {}) {
  // A tap in private is answered in its group, where there is nothing to quote.
  const quote = msg.key.remoteJid === chatId ? { quoted: msg } : undefined;
  try {
    await sendText(sock, chatId, { text, ...options }, quote);
  } catch (err: any) {
    await sendText(sock, chatId, { text, mentions: options.mentions, plainHint: options.plainHint });
  }
}

/** Replies with a service result's message, in the language the service resolved for the chat. */
export async function replyResult(msg: WAMessage, chatId: string, sock: WASocket, result: ServiceResult, locale: Locale, options: Omit<OutgoingText, 'text'> = {}) {
  await safeReply(msg, chatId, sock, renderMessage(result.locale ?? locale, result.messageKey, result.params), options);
}

/** Replies to a command that opens an event, adding the sign-up button when it did. */
export async function replyWithSignUp(deps: Deps, msg: WAMessage, chatId: string, sock: WASocket, result: ServiceResult, locale: Locale) {
  const buttons = result.success ? eventButtons(deps.db, chatId, result.locale ?? locale) : [];
  const plainHint = buttons.length > 0 ? t(result.locale ?? locale, 'hintJoin') : undefined;
  await replyResult(msg, chatId, sock, result, locale, { buttons, plainHint });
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
export async function sendAside(chatId: string, sock: WASocket, text: string, mentions: string[], buttons?: Button[], plainHint?: string) {
  try {
    await sendText(sock, chatId, { text, mentions, buttons, plainHint });
  } catch (err) {
    console.error('Failed to send follow-up message:', err);
  }
}

export async function sendCheer(chatId: string, sock: WASocket, locale: Locale, messageKey: keyof MessageTemplates, params: unknown[], mentions: string[]) {
  await sendAside(chatId, sock, renderMessage(locale, messageKey, params), mentions);
}

export async function isAdmin(chatId: string, userId: string, sock: WASocket): Promise<boolean> {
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
export async function ensureAdmin(msg: WAMessage, chatId: string, userId: string, sock: WASocket, locale: Locale): Promise<boolean> {
  if (await isAdmin(chatId, userId, sock)) return true;
  await safeReply(msg, chatId, sock, t(locale, 'adminOnly'));
  return false;
}
