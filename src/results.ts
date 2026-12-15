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

/**
 * Lines the typed arguments of !result up with the resolved @mentions, keeping
 * the order they were typed in: that order is the result, so a guest typed
 * between two mentions must stay in its slot.
 *
 * A mention reaches the text either as "@34600111222" or wrapped in isolate
 * marks ("⁨@Ana López⁩"), which the tokenizer splits at the space, so the
 * wrapped form is read up to its closing mark.
 *
 * Returns null when the mention tokens and the real mentions do not line up
 * (an "@Ana" typed by hand, or the bot mentioned mid-command): pairing them
 * anyway would shift every later player into the wrong slot, and with medals
 * the slot is the result.
 */
export function pairArgsWithMentions(args: readonly string[], mentions: ReadonlyArray<{ jids: string[]; name: string }>): ResultTarget[] | null {
  const targets: ResultTarget[] = [];
  let nextMention = 0;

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

    const mention = mentions[nextMention++];
    if (!mention) return null;
    targets.push({ userIds: mention.jids, name: mention.name });
  }

  return nextMention === mentions.length ? targets : null;
}
