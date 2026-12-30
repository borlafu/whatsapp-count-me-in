import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { t, type Locale } from '../i18n.js';
import { buildLeaderboard, buildMedalBoard, formatMedalCount, rankMarker, STATS_TOP, type LeaderboardRow, type MedalBoardRow } from '../stats.js';
import { pairArgsWithMentions } from '../results.js';
import { ensureAdmin, replyResult, safeReply } from './replies.js';
import { resolveMentions, type Mention } from './mentions.js';
import type { Deps } from './deps.js';

export async function handleStats(deps: Deps, msg: WAMessage, chatId: string, senderId: string, sock: WASocket, locale: Locale) {
  const { events, attendance } = deps.db.getAttendanceStats(chatId);
  const board = buildLeaderboard(events, attendance);
  if (board.rows.length === 0) {
    return await safeReply(msg, chatId, sock, t(locale, 'statsEmpty'));
  }

  const nameOf = (row: LeaderboardRow) => deps.contactNames.get(row.userId) ?? row.userName;
  const medalsByUser = new Map(buildMedalBoard(deps.db.getChatMedals(chatId).medals).map(m => [m.userId, m]));
  const withMedals = (line: string, userId: string) => {
    const medals = medalsByUser.get(userId);
    const count = medals ? formatMedalCount(medals.gold, medals.silver) : '';
    return count ? `${line} · ${count}` : line;
  };
  const lines = [t(locale, 'statsHeader', board.totalEvents), ''];
  for (const row of board.rows.slice(0, STATS_TOP)) {
    lines.push(withMedals(t(locale, 'statsRow', rankMarker(row.rank), nameOf(row), row.attended, board.totalEvents, row.currentStreak), row.userId));
  }

  // The asker's own place, when they attended but did not make the list.
  const own = board.rows.findIndex(row => row.userId === senderId);
  if (own >= STATS_TOP) {
    const row = board.rows[own]!;
    lines.push('', withMedals(t(locale, 'statsYou', row.rank, row.attended, board.totalEvents, row.currentStreak), row.userId));
  }

  await safeReply(msg, chatId, sock, lines.join('\n'));
}

/**
 * Without names, shows the last pool's result to anyone. With names, records
 * it: admins only, like every command that changes the group's records.
 */
export async function handleResult(deps: Deps, msg: WAMessage, chatId: string, userId: string, args: string[], mentions: Mention[], sock: WASocket, locale: Locale) {
  if (args.length === 0) {
    return await replyResult(msg, chatId, sock, deps.eventService.getResult(chatId), locale);
  }
  if (!(await ensureAdmin(msg, chatId, userId, sock, locale))) return;

  const resolved = mentions.length > 0 ? await resolveMentions(deps, chatId, mentions, sock) : [];
  const targets = pairArgsWithMentions(args, resolved);
  if (!targets) return await safeReply(msg, chatId, sock, t(locale, 'resultMentionMismatch'));
  await replyResult(msg, chatId, sock, deps.eventService.recordResult(chatId, targets), locale);
}

export async function handleMedals(deps: Deps, msg: WAMessage, chatId: string, senderId: string, sock: WASocket, locale: Locale) {
  const { pools, medals } = deps.db.getChatMedals(chatId);
  const board = buildMedalBoard(medals);
  if (board.length === 0) {
    return await safeReply(msg, chatId, sock, t(locale, 'medalsEmpty'));
  }

  const nameOf = (row: MedalBoardRow) => deps.contactNames.get(row.userId) ?? row.userName;
  const lines = [t(locale, 'medalsHeader', pools), ''];
  for (const row of board.slice(0, STATS_TOP)) {
    lines.push(t(locale, 'medalsRow', rankMarker(row.rank), nameOf(row), formatMedalCount(row.gold, row.silver)));
  }

  // The asker's own place, when they have a medal but did not make the list.
  const own = board.findIndex(row => row.userId === senderId);
  if (own >= STATS_TOP) {
    const row = board[own]!;
    lines.push('', t(locale, 'medalsYou', row.rank, formatMedalCount(row.gold, row.silver)));
  }

  await safeReply(msg, chatId, sock, lines.join('\n'));
}
