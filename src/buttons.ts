import type { MiscMessageGenerationOptions, WASocket } from '@whiskeysockets/baileys';
import { holdsSpot, type DatabaseManager } from './Database.js';
import { t, type Locale } from './i18n.js';

const ACTIONS = ['join', 'confirm', 'decline'] as const;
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
  /** Shortcuts for what the text already says: some chats get the text alone. */
  buttons?: Button[] | undefined;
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

/** The sign-up button for the chat's active event; empty when nobody can sign up. */
export function signUpButtons(db: DatabaseManager, chatId: string, locale: Locale): Button[] {
  const event = db.getActiveEvent(chatId);
  if (!event || event.groups_triggered) return [];
  const taken = db.getParticipants(event.id).filter(p => holdsSpot(p.status)).length;
  const label = taken < event.slots ? 'buttonJoin' : 'buttonJoinWaitlist';
  return [{ id: buttonId('join', event.id), text: t(locale, label) }];
}

/** The answers to a freed spot, for the person it was offered to. */
export function offerButtons(eventId: number, locale: Locale): Button[] {
  return [
    { id: buttonId('confirm', eventId), text: t(locale, 'buttonConfirm') },
    { id: buttonId('decline', eventId), text: t(locale, 'buttonDecline') },
  ];
}

/** BUTTON_CHATS lists the group ids that get buttons, separated by commas; "*" means every group. */
function areButtonsEnabled(chatId: string): boolean {
  const chats = (process.env['BUTTON_CHATS'] ?? '').split(',').map(chat => chat.trim());
  return chats.includes('*') || chats.includes(chatId);
}

/** Sends a text, with its buttons where they are enabled and as plain text everywhere else. */
export async function sendText(
  sock: WASocket,
  chatId: string,
  { text, mentions = [], buttons = [] }: OutgoingText,
  options?: MiscMessageGenerationOptions,
): Promise<void> {
  if (buttons.length > 0 && text.length <= MAX_BUTTON_BODY && areButtonsEnabled(chatId)) {
    try {
      await sock.sendMessage(chatId, { replyButtons: { body: text, buttons }, mentions }, options);
      return;
    } catch (err) {
      console.warn('Could not send a message with buttons; sending it as plain text:', err);
    }
  }
  await sock.sendMessage(chatId, { text, mentions }, options);
}
