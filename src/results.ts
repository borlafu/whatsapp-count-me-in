import { fold } from './nameMatch.js';

/** Players per couple: the first couple typed gets gold, the second silver. */
export const COUPLE_SIZE = 2;
/** Players named in one pool result: the two couples left on the top court. */
export const RESULT_SLOTS = COUPLE_SIZE * 2;

/** One player named in !result: by @mention (with every id they go by) or by typed name. */
export interface ResultTarget {
  userIds: string[];
  name: string;
}

const ISOLATE_START = '⁨';
const ISOLATE_END = '⁩';

type ResolvedMention = { jids: string[]; name: string };

/** The user part of a JID: "34600111222" for "34600111222@s.whatsapp.net". */
const userPart = (jid: string): string => jid.split('@')[0]!.split(':')[0]!;

/**
 * Finds the mention a token stands for. "@34600111222" carries the digits of
 * one of the member's ids (phone number or LID); an isolate-wrapped token
 * carries their display name instead.
 */
function findMention(token: string, isIsolated: boolean, unused: readonly ResolvedMention[]): ResolvedMention | undefined {
  if (!isIsolated) {
    const digits = token.slice(1);
    return unused.find(m => m.jids.some(jid => userPart(jid) === digits));
  }
  // The text holds the sender's name for them, the mention the member's own:
  // "Ana López" and "Ana" are the same person, so either may extend the other.
  const typed = fold(token.replace(/[⁨⁩@]/g, ''));
  const sameName = (name: string) => {
    const known = fold(name);
    return known === typed || known.startsWith(`${typed} `) || typed.startsWith(`${known} `);
  };
  const matches = unused.filter(m => sameName(m.name));
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Lines the typed arguments of !result up with the resolved @mentions, keeping
 * the order they were typed in: that order is the result, so a guest typed
 * between two mentions must stay in its slot.
 *
 * Each mention token is matched to its member by id, never by position:
 * WhatsApp's list of mentioned ids does not follow the order of the text, and
 * pairing by position handed gold to the couple typed second.
 *
 * A mention reaches the text either as "@34600111222" or wrapped in isolate
 * marks ("⁨@Ana López⁩"), which the tokenizer splits at the space, so the
 * wrapped form is read up to its closing mark.
 *
 * Returns null when a token matches no mention, or a mention is left over (an
 * "@Ana" typed by hand, the same person twice, the bot mentioned mid-command):
 * guessing would put a player in the wrong slot, and with medals the slot is
 * the result.
 */
export function pairArgsWithMentions(args: readonly string[], mentions: readonly ResolvedMention[]): ResultTarget[] | null {
  const targets: ResultTarget[] = [];
  let unused = [...mentions];

  for (let i = 0; i < args.length; i++) {
    let token = args[i]!;
    const isIsolated = token.startsWith(ISOLATE_START);
    if (isIsolated) {
      while (!args[i]!.endsWith(ISOLATE_END) && i < args.length - 1) token += ` ${args[++i]}`;
    }
    if (!isIsolated && !token.startsWith('@')) {
      targets.push({ userIds: [], name: token });
      continue;
    }

    const mention = findMention(token, isIsolated, unused);
    if (!mention) return null;
    unused = unused.filter(m => m !== mention);
    targets.push({ userIds: mention.jids, name: mention.name });
  }

  return unused.length === 0 ? targets : null;
}
