import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { jidNormalizedUser } from '@whiskeysockets/baileys';
import { collectMemberJids, findParticipant, resolveMemberName } from '../memberNames.js';
import type { Deps } from './deps.js';

/** One @mention, paired with the display name the sender's client wrote for it. */
export interface Mention {
  jid: string;
  isolateName: string | undefined;
}

/** Every id the bot answers to, so it can tell when a message addresses it. */
export function collectBotJids(sock: WASocket): string[] {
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
export function collectMentions(msg: WAMessage, mentionedJids: string[], botJids: string[]): Mention[] {
  const text = msg.message?.extendedTextMessage?.text ?? '';
  const isolateNames = [...text.matchAll(/⁨([^⁩]+)⁩/g)].map(m => m[1]!);

  return mentionedJids
    .map((jid, i) => ({ jid, isolateName: isolateNames[i] }))
    .filter(mention => !botJids.includes(mention.jid));
}

/**
 * Resolves @mentions to every id each member is known by plus their best
 * display name, fetching group metadata once for the whole batch.
 */
export async function resolveMentions(deps: Deps, chatId: string, mentions: Mention[], sock: WASocket): Promise<Array<{ jid: string; jids: string[]; name: string }>> {
  const metadata = await sock.groupMetadata(chatId);
  const resolved: Array<{ jid: string; jids: string[]; name: string }> = [];

  for (const mention of mentions) {
    const participant = findParticipant(metadata.participants, mention.jid);
    const jids = await collectMemberJids(mention.jid, participant, sock);
    const name = resolveMemberName(jids, participant, deps.contactNames, mention.isolateName);
    resolved.push({ jid: mention.jid, jids, name });
  }

  return resolved;
}
