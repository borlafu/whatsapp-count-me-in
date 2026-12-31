import type { MiscMessageGenerationOptions, WASocket } from '@whiskeysockets/baileys';
import { holdsSpot, type DatabaseManager, type WhatsAppEvent } from './Database.js';
import { t, type Locale } from './i18n.js';

const ACTIONS = ['join', 'confirm', 'decline', 'menu', 'leave', 'status', 'help'] as const;
export type ButtonAction = (typeof ACTIONS)[number];

export interface Button {
  id: string;
  text: string;
}

export interface ButtonTap {
  action: ButtonAction;
  eventId: number;
}

export interface OutgoingText {
  text: string;
  mentions?: string[] | undefined;
  /** Shortcuts for what the text already says: the text goes alone if they cannot be sent. */
  buttons?: Button[] | undefined;
  /** The commands that do what the buttons do, added only when the text goes without them. */
  plainHint?: string | undefined;
}

/** Longer texts go out without buttons, so a client's body limit never cuts a participant list short. */
export const MAX_BUTTON_BODY = 1024;

const BUTTON_ID = new RegExp(`^cmi:(${ACTIONS.join('|')}):(\\d+)$`);

/** The event travels in the id, so a button left in the chat history cannot act on a later event. */
const buttonId = (action: ButtonAction, eventId: number): string => `cmi:${action}:${eventId}`;

/** Reads the id of a tapped button. Ids come from the sender's client, so anything unexpected is no tap. */
export function parseButtonId(id: string | undefined): ButtonTap | undefined {
  const match = BUTTON_ID.exec(id ?? '');
  return match ? { action: match[1] as ButtonAction, eventId: Number(match[2]) } : undefined;
}

const hasFreeSpot = (db: DatabaseManager, event: WhatsAppEvent): boolean =>
  db.getParticipants(event.id).filter(p => holdsSpot(p.status)).length < event.slots;

const joinButton = (db: DatabaseManager, event: WhatsAppEvent, locale: Locale): Button =>
  ({ id: buttonId('join', event.id), text: t(locale, hasFreeSpot(db, event) ? 'buttonJoin' : 'buttonJoinWaitlist') });

/**
 * The buttons under the chat's active event: sign up, while anyone still can,
 * and the private menu, which stays for those who need to withdraw.
 */
export function eventButtons(db: DatabaseManager, chatId: string, locale: Locale): Button[] {
  const event = db.getActiveEvent(chatId);
  if (!event) return [];
  const menu = { id: buttonId('menu', event.id), text: t(locale, 'buttonMenu') };
  return event.groups_triggered ? [menu] : [joinButton(db, event, locale), menu];
}

/** What one person can do about an event, for their private chat with the bot. */
export function privateMenu(
  db: DatabaseManager,
  event: WhatsAppEvent,
  userId: string,
  locale: Locale,
  groupName?: string,
): { text: string; buttons: Button[]; plainHint: string } {
  const status = db.getParticipant(event.id, userId)?.status;
  const leave = { id: buttonId('leave', event.id), text: t(locale, 'buttonLeave') };
  // Same rule as !leave: after the teams are drawn a spot needs someone to take it.
  const locked = !!event.groups_triggered && !db.getNextInWaitlist(event.id);

  let lines: string[];
  let buttons: Button[] = [];
  if (status === 'pending_promotion') {
    lines = [t(locale, 'menuPending')];
    buttons = offerButtons(event.id, locale);
  } else if (status) {
    lines = [t(locale, status === 'joined' ? 'menuJoined' : 'menuWaitlisted')];
    if (locked) lines.push(t(locale, 'leaveLockedNoWaitlist'));
    else buttons = [leave];
  } else {
    lines = [t(locale, 'menuNotSignedUp')];
    if (event.groups_triggered) lines.push(t(locale, 'registrationsClosed'));
    else buttons = [joinButton(db, event, locale)];
  }
  // Menus from several groups share one private chat, and event titles repeat,
  // so each opens with the group and the event.
  lines.unshift(`*${event.title}*`);
  if (groupName) lines.unshift(t(locale, 'menuGroup', groupName));
  buttons.push(
    { id: buttonId('status', event.id), text: t(locale, 'buttonStatus') },
    { id: buttonId('help', event.id), text: t(locale, 'buttonHelp') },
  );
  return { text: lines.join('\n'), buttons, plainHint: t(locale, 'menuCommands') };
}

/** The answers to a freed spot, for the person it was offered to. */
export function offerButtons(eventId: number, locale: Locale): Button[] {
  return [
    { id: buttonId('confirm', eventId), text: t(locale, 'buttonConfirm') },
    { id: buttonId('decline', eventId), text: t(locale, 'buttonDecline') },
  ];
}

/** Sends a text with its buttons, or as plain text if it has none, is too long or they fail. */
export async function sendText(
  sock: WASocket,
  chatId: string,
  { text, mentions = [], buttons = [], plainHint }: OutgoingText,
  options?: MiscMessageGenerationOptions,
): Promise<void> {
  if (buttons.length > 0 && text.length <= MAX_BUTTON_BODY) {
    try {
      await sock.sendMessage(chatId, { replyButtons: { body: text, buttons }, mentions }, options);
      return;
    } catch (err) {
      console.warn('Could not send a message with buttons; sending it as plain text:', err);
    }
  }
  await sock.sendMessage(chatId, { text: plainHint ? `${text}\n${plainHint}` : text, mentions }, options);
}
