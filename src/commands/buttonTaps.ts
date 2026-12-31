import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { getInteractiveResponse, jidNormalizedUser } from '@whiskeysockets/baileys';
import { renderMessage, t, type Locale } from '../i18n.js';
import { parseButtonId, privateMenu, sendText, type ButtonTap } from '../buttons.js';
import { collectMemberJids, findParticipant, resolveMemberName } from '../memberNames.js';
import { safeReply } from './replies.js';
import { collectBotJids } from './mentions.js';
import { handleJoin, replyToWithdrawal, statusBoard } from './participation.js';
import type { Deps } from './deps.js';

/**
 * Runs the command a button stands for.
 */
export async function handleTap(deps: Deps, msg: WAMessage, chatId: string, userId: string, userName: string, tap: ButtonTap, sock: WASocket) {
  console.log(`Button tapped: ${tap.action} on event ${tap.eventId}`);
  const locale = deps.db.getLocale(chatId);
  if (deps.db.getActiveEvent(chatId)?.id !== tap.eventId) {
    return await safeReply(msg, chatId, sock, t(locale, 'buttonStale'));
  }

  if (tap.action === 'menu') {
    try {
      const subject = await groupName(chatId, sock);
      return await sendMenu(deps, userId, tap.eventId, userId, sock, subject);
    } catch (err) {
      console.warn('Could not send the private menu:', err);
      return await safeReply(msg, chatId, sock, t(locale, 'menuNotSent'));
    }
  }
  // Only the private menu offers these. Leaving stays there so a stray tap costs two.
  if (tap.action === 'leave' || tap.action === 'status' || tap.action === 'help') return;

  // Anyone in the group can tap an offer. Without this check, a confirmed
  // player tapping someone else's "Decline" would give up their own spot.
  const isOffer = tap.action !== 'join';
  if (isOffer && deps.db.getParticipant(tap.eventId, userId)?.status !== 'pending_promotion') {
    return await safeReply(msg, chatId, sock, t(locale, 'buttonNotYours'));
  }

  if (tap.action === 'decline') {
    return await replyToWithdrawal(deps, msg, chatId, sock, locale, deps.eventService.leaveEvent(chatId, userId));
  }
  await handleJoin(deps, msg, chatId, userId, userName, sock, locale, false);
}

/**
 * Runs a button tapped in the private menu. The event it names says which
 * group it acts on, and the change is announced there like the typed command.
 * The id comes from the sender's client, so only members of that group count,
 * and only for what their menu offers right now.
 */
export async function handlePrivateTap(deps: Deps, msg: WAMessage, privateChatId: string, sock: WASocket) {
  const tap = parseButtonId(getInteractiveResponse(msg)?.id);
  if (!tap || tap.action === 'menu') return;

  // The bot's own account only taps in the chat with itself.
  const botJids = collectBotJids(sock);
  if (msg.key.fromMe && !botJids.includes(jidNormalizedUser(privateChatId))) return;
  const senderIds = msg.key.fromMe
    ? botJids
    : [privateChatId, msg.key.remoteJidAlt].filter((id): id is string => !!id).map(jidNormalizedUser);

  const event = deps.db.getEvent(tap.eventId);
  if (!event) return;
  const groupId = event.chat_id;
  const { participants, subject } = await sock.groupMetadata(groupId);
  const member = senderIds.map(id => findParticipant(participants, id)).find(p => !!p);
  if (!member) return;

  // A private chat may know someone by another id than the group does.
  const ids = [...new Set((await Promise.all(senderIds.map(id => collectMemberJids(id, member, sock)))).flat())];
  const userId = ids.find(id => deps.db.getParticipant(event.id, id)) ?? jidNormalizedUser(member.id);
  console.log(`Private button tapped: ${tap.action} on event ${tap.eventId}`);
  const locale = deps.db.getLocale(groupId);

  // The command list is the same whatever became of the event.
  if (tap.action === 'help') {
    const text = `${t(locale, 'helpInGroup')}\n\n${t(locale, 'helpMessage')}`;
    return await safeReply(msg, privateChatId, sock, withGroup(locale, subject, text));
  }

  if (deps.db.getActiveEvent(groupId)?.id !== event.id) {
    return await safeReply(msg, privateChatId, sock, withGroup(locale, subject, t(locale, 'menuStale')));
  }

  if (tap.action === 'status') {
    const board = statusBoard(deps, groupId, locale);
    const text = 'result' in board ? renderMessage(locale, board.result.messageKey, board.result.params) : board.text;
    const mentions = 'result' in board ? [] : board.mentions;
    return await safeReply(msg, privateChatId, sock, withGroup(locale, subject, text), { mentions });
  }

  const offered = privateMenu(deps.db, event, userId, locale).buttons.map(b => parseButtonId(b.id)!.action);
  // A menu from before the person's situation changed just gets a fresh one.
  if (offered.includes(tap.action)) {
    if (tap.action === 'leave' || tap.action === 'decline') {
      await replyToWithdrawal(deps, msg, groupId, sock, locale, deps.eventService.leaveEvent(groupId, userId));
    } else {
      const name = msg.pushName || resolveMemberName(ids, member, deps.contactNames, undefined);
      await handleJoin(deps, msg, groupId, userId, name, sock, locale, false);
    }
  }
  await sendMenu(deps, privateChatId, event.id, userId, sock, subject);
}

/** Names the group above a private answer, since several groups share that chat. */
const withGroup = (locale: Locale, subject: string | undefined, text: string): string =>
  subject ? `${t(locale, 'menuGroup', subject)}\n${text}` : text;

/** The group's title, or nothing: a menu without it beats no menu. */
async function groupName(groupId: string, sock: WASocket): Promise<string | undefined> {
  try {
    return (await sock.groupMetadata(groupId))?.subject;
  } catch (err) {
    console.warn(`Could not read the name of ${groupId}:`, err);
    return undefined;
  }
}

async function sendMenu(deps: Deps, privateChatId: string, eventId: number, userId: string, sock: WASocket, groupName?: string) {
  const event = deps.db.getEvent(eventId)!;
  const menu = privateMenu(deps.db, event, userId, deps.db.getLocale(event.chat_id), groupName);
  await sendText(sock, privateChatId, menu);
}
