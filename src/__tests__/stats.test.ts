import { describe, it, expect, beforeEach } from 'vitest';
import { buildLeaderboard, buildMedalBoard, formatMedalCount, rankMarker, STATS_TOP } from '../stats.js';
import { DatabaseManager } from '../Database.js';

const att = (event_id: number, user_id: string, user_name = user_id) => ({ event_id, user_id, user_name });

describe('buildLeaderboard', () => {
  const events = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];

  it('is empty when no event has finished', () => {
    expect(buildLeaderboard([], [])).toEqual({ totalEvents: 0, rows: [] });
  });

  it('ranks by how many events each person attended', () => {
    const board = buildLeaderboard(events, [
      att(1, 'ana'), att(2, 'ana'), att(3, 'ana'),
      att(1, 'luis'), att(2, 'luis'),
      att(1, 'bo'),
    ]);

    expect(board.totalEvents).toBe(4);
    expect(board.rows.map(r => [r.userId, r.attended, r.rank])).toEqual([
      ['ana', 3, 1],
      ['luis', 2, 2],
      ['bo', 1, 3],
    ]);
  });

  it('gives people with the same count the same rank, longest current streak first', () => {
    const board = buildLeaderboard(events, [
      att(1, 'old'), att(2, 'old'),
      att(3, 'new'), att(4, 'new'),
    ]);

    expect(board.rows.map(r => [r.userId, r.rank])).toEqual([['new', 1], ['old', 1]]);
  });

  it('counts the current streak back from the most recent event', () => {
    const board = buildLeaderboard(events, [
      att(1, 'ana'), att(3, 'ana'), att(4, 'ana'),
      att(1, 'luis'), att(2, 'luis'), att(3, 'luis'),
    ]);

    const byId = Object.fromEntries(board.rows.map(r => [r.userId, r.currentStreak]));
    expect(byId).toEqual({ ana: 2, luis: 0 });
  });

  it('shows the name the person used most recently', () => {
    const board = buildLeaderboard(events, [
      att(1, 'ana', 'Ana'),
      att(3, 'ana', 'Ana G.'),
    ]);

    expect(board.rows[0]!.userName).toBe('Ana G.');
  });

  it('breaks full ties by name so the order is stable', () => {
    const board = buildLeaderboard(events, [att(1, 'zed', 'Zed'), att(1, 'amy', 'Amy')]);

    expect(board.rows.map(r => r.userName)).toEqual(['Amy', 'Zed']);
  });

  it('ignores attendance rows for events that are not in the list', () => {
    const board = buildLeaderboard([{ id: 1 }], [att(1, 'ana'), att(99, 'ana'), att(99, 'ghost')]);

    expect(board.rows).toEqual([expect.objectContaining({ userId: 'ana', attended: 1 })]);
  });
});

describe('rankMarker', () => {
  it('uses medals for the podium and a number after that', () => {
    expect(rankMarker(1)).toBe('🥇');
    expect(rankMarker(2)).toBe('🥈');
    expect(rankMarker(3)).toBe('🥉');
    expect(rankMarker(4)).toBe('4.');
  });
});

describe('STATS_TOP', () => {
  it('shows a short list so the message stays readable in a group', () => {
    expect(STATS_TOP).toBe(5);
  });
});

describe('DatabaseManager.getAttendanceStats', () => {
  let db: DatabaseManager;
  const chat = '1@g.us';
  const admin = 'admin@s.whatsapp.net';

  beforeEach(() => {
    db = new DatabaseManager(':memory:');
  });

  function finishedEvent(chatId: string, at: string, attendees: Array<[string, string, 'joined' | 'waitlisted' | 'withdrawn']>): number {
    const id = Number(db.createEvent(chatId, 'Padel', 10, true, admin, at, 'UTC'));
    for (const [userId, name, status] of attendees) db.addParticipant(id, userId, name, status);
    db.concludeEvent(id);
    return id;
  }

  it('returns only finished, dated events of this chat, oldest first', () => {
    const second = finishedEvent(chat, '2026-03-08T18:00:00Z', []);
    const first = finishedEvent(chat, '2026-03-01T18:00:00Z', []);
    finishedEvent('other@g.us', '2026-03-02T18:00:00Z', []);
    db.createEvent(chat, 'Still open', 10, true, admin, '2026-04-01T18:00:00Z', 'UTC');
    const untimed = Number(db.createEvent(chat, 'No date', 10, true, admin));
    db.concludeEvent(untimed);

    const { events } = db.getAttendanceStats(chat);

    expect(events.map(e => e.id)).toEqual([first, second]);
  });

  it('counts only confirmed spots, and never guests', () => {
    const id = finishedEvent(chat, '2026-03-01T18:00:00Z', [
      ['ana@s.whatsapp.net', 'Ana', 'joined'],
      ['luis@s.whatsapp.net', 'Luis', 'waitlisted'],
      ['bo@s.whatsapp.net', 'Bo', 'withdrawn'],
      ['guest:abc', 'Ana guest', 'joined'],
    ]);

    const { attendance } = db.getAttendanceStats(chat);

    expect(attendance).toEqual([{ event_id: id, user_id: 'ana@s.whatsapp.net', user_name: 'Ana' }]);
  });

  it('counts a spot that was still on offer when the event ended', () => {
    const id = Number(db.createEvent(chat, 'Padel', 10, true, admin, '2026-03-01T18:00:00Z', 'UTC'));
    db.addParticipant(id, 'ana@s.whatsapp.net', 'Ana', 'pending_promotion');
    db.concludeEvent(id);

    expect(db.getAttendanceStats(chat).attendance).toHaveLength(1);
  });
});

const medal = (event_id: number, user_id: string, kind: 'gold' | 'silver', user_name = user_id) => ({ event_id, user_id, user_name, medal: kind });

describe('buildMedalBoard', () => {
  it('is empty when no result was recorded', () => {
    expect(buildMedalBoard([])).toEqual([]);
  });

  it('ranks by golds, then silvers', () => {
    const rows = buildMedalBoard([
      medal(1, 'ana', 'gold'), medal(2, 'ana', 'silver'),
      medal(1, 'luis', 'gold'), medal(2, 'luis', 'gold'),
      medal(1, 'bo', 'silver'), medal(2, 'bo', 'silver'), medal(3, 'bo', 'silver'),
    ]);

    expect(rows.map(r => [r.userId, r.gold, r.silver, r.rank])).toEqual([
      ['luis', 2, 0, 1],
      ['ana', 1, 1, 2],
      ['bo', 0, 3, 3],
    ]);
  });

  it('gives the same medal count the same rank and orders the tie by name', () => {
    const rows = buildMedalBoard([medal(1, 'zed', 'gold', 'Zed'), medal(1, 'amy', 'gold', 'Amy')]);

    expect(rows.map(r => [r.userName, r.rank])).toEqual([['Amy', 1], ['Zed', 1]]);
  });

  it('shows the name the person used most recently', () => {
    const rows = buildMedalBoard([medal(1, 'ana', 'gold', 'Ana'), medal(2, 'ana', 'gold', 'Ana G.')]);

    expect(rows[0]!.userName).toBe('Ana G.');
  });
});

describe('formatMedalCount', () => {
  it('lists golds then silvers and leaves out a kind with none', () => {
    expect(formatMedalCount(2, 1)).toBe('2🥇 1🥈');
    expect(formatMedalCount(0, 3)).toBe('3🥈');
    expect(formatMedalCount(1, 0)).toBe('1🥇');
  });

  it('is empty for someone without medals', () => {
    expect(formatMedalCount(0, 0)).toBe('');
  });
});
