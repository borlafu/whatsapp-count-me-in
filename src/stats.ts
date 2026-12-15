/** Names shown on the leaderboard; the asker's own place is added below it if they miss the cut. */
export const STATS_TOP = 5;

export interface AttendanceRow {
  event_id: number;
  user_id: string;
  user_name: string;
}

export interface LeaderboardRow {
  userId: string;
  /** The name the person used most recently. */
  userName: string;
  attended: number;
  /** Finished events attended in a row, counting back from the latest. */
  currentStreak: number;
  /** 1-based; people with the same attendance share a rank. */
  rank: number;
}

export interface Leaderboard {
  totalEvents: number;
  rows: LeaderboardRow[];
}

/**
 * Ranks a group's members by how many finished events they attended.
 *
 * `events` are the finished events oldest first; `attendance` has one row per
 * confirmed spot, also oldest first, so the last name seen for a person is the
 * one they use now.
 */
export function buildLeaderboard(events: Array<{ id: number }>, attendance: AttendanceRow[]): Leaderboard {
  const eventIds = new Set(events.map(e => e.id));
  const byUser = new Map<string, { name: string; events: Set<number> }>();

  for (const row of attendance) {
    if (!eventIds.has(row.event_id)) continue;
    const entry = byUser.get(row.user_id) ?? { name: row.user_name, events: new Set<number>() };
    entry.name = row.user_name;
    entry.events.add(row.event_id);
    byUser.set(row.user_id, entry);
  }

  const unranked = [...byUser.entries()].map(([userId, { name, events: attended }]) => {
    let currentStreak = 0;
    for (let i = events.length - 1; i >= 0 && attended.has(events[i]!.id); i--) currentStreak++;
    return { userId, userName: name, attended: attended.size, currentStreak };
  });

  unranked.sort((a, b) =>
    b.attended - a.attended || b.currentStreak - a.currentStreak || a.userName.localeCompare(b.userName));

  const rows = unranked.map(row => ({
    ...row,
    rank: 1 + unranked.filter(other => other.attended > row.attended).length,
  }));

  return { totalEvents: events.length, rows };
}

/** One medal from a recorded pool result. */
export interface MedalRow {
  event_id: number;
  user_id: string;
  user_name: string;
  medal: 'gold' | 'silver';
}

export interface MedalBoardRow {
  userId: string;
  /** The name the person used most recently. */
  userName: string;
  gold: number;
  silver: number;
  /** 1-based; people with the same golds and silvers share a rank. */
  rank: number;
}

/**
 * Ranks a group's members by golds, then silvers. `medals` are oldest first,
 * so the last name seen for a person is the one they use now.
 */
export function buildMedalBoard(medals: readonly MedalRow[]): MedalBoardRow[] {
  const byUser = new Map<string, { userId: string; userName: string; gold: number; silver: number }>();
  for (const row of medals) {
    const entry = byUser.get(row.user_id) ?? { userId: row.user_id, userName: row.user_name, gold: 0, silver: 0 };
    byUser.set(row.user_id, {
      ...entry,
      userName: row.user_name,
      gold: entry.gold + (row.medal === 'gold' ? 1 : 0),
      silver: entry.silver + (row.medal === 'silver' ? 1 : 0),
    });
  }

  const outranks = (a: { gold: number; silver: number }, b: { gold: number; silver: number }) =>
    a.gold > b.gold || (a.gold === b.gold && a.silver > b.silver);

  const sorted = [...byUser.values()].sort((a, b) =>
    b.gold - a.gold || b.silver - a.silver || a.userName.localeCompare(b.userName));

  return sorted.map(row => ({ ...row, rank: 1 + sorted.filter(other => outranks(other, row)).length }));
}

/** "2🥇 1🥈", leaving out a kind with none; empty for someone without medals. */
export function formatMedalCount(gold: number, silver: number): string {
  return [gold > 0 ? `${gold}🥇` : '', silver > 0 ? `${silver}🥈` : ''].filter(Boolean).join(' ');
}

const MEDALS = ['🥇', '🥈', '🥉'];

export function rankMarker(rank: number): string {
  return MEDALS[rank - 1] ?? `${rank}.`;
}
