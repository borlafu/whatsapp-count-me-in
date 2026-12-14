import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { backupDueTargets, startBackupSchedule, type BackupTarget } from '../backup.js';

const DAY_MS = 86_400_000;
const T0 = Date.parse('2026-12-14T10:00:00.000Z');

describe('database backups', () => {
  let root: string;
  let backupDir: string;
  let eventsDb: string;
  let authDb: string;
  let targets: BackupTarget[];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'backup-test-'));
    backupDir = path.join(root, 'backups');
    eventsDb = path.join(root, 'events.db');
    authDb = path.join(root, 'auth.db');
    for (const [file, value] of [[eventsDb, 'event-data'], [authDb, 'auth-data']] as const) {
      const db = new Database(file);
      db.pragma('journal_mode = WAL');
      db.exec('CREATE TABLE t (v TEXT)');
      db.prepare('INSERT INTO t VALUES (?)').run(value);
      db.close();
    }
    targets = [
      { name: 'events', source: eventsDb },
      { name: 'auth', source: authDb },
    ];
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  });

  const files = async () => (await readdir(backupDir)).sort();
  const readBackup = (file: string) => {
    const db = new Database(path.join(backupDir, file), { readonly: true });
    const row = db.prepare('SELECT v FROM t').get() as { v: string };
    db.close();
    return row.v;
  };

  it('writes a complete, readable copy of each database', async () => {
    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });

    expect(await files()).toEqual(['auth-20261214T100000Z.db', 'events-20261214T100000Z.db']);
    expect(readBackup('events-20261214T100000Z.db')).toBe('event-data');
    expect(readBackup('auth-20261214T100000Z.db')).toBe('auth-data');
  });

  it('captures data that is still in the WAL of a database in use', async () => {
    const live = new Database(eventsDb);
    live.pragma('journal_mode = WAL');
    live.prepare('INSERT INTO t VALUES (?)').run('written-just-now');

    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });
    live.close();

    const db = new Database(path.join(backupDir, 'events-20261214T100000Z.db'), { readonly: true });
    const values = (db.prepare('SELECT v FROM t ORDER BY rowid').all() as Array<{ v: string }>).map(r => r.v);
    db.close();
    expect(values).toEqual(['event-data', 'written-just-now']);
  });

  it('keeps the backups private: session keys are inside the auth copy', async () => {
    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });

    expect((await stat(backupDir)).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(backupDir, 'auth-20261214T100000Z.db'))).mode & 0o777).toBe(0o600);
  });

  it('does nothing when the newest backup is younger than a day', async () => {
    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });

    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 + DAY_MS - 1_000 });

    expect(await files()).toHaveLength(2);
  });

  it('takes a new backup once the newest is a day old', async () => {
    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });

    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 + DAY_MS });

    expect(await files()).toHaveLength(4);
  });

  it('keeps only the newest N backups of each database', async () => {
    for (let day = 0; day < 5; day++) {
      await backupDueTargets({ targets, dir: backupDir, keep: 3, now: T0 + day * DAY_MS });
    }

    expect(await files()).toEqual([
      'auth-20261216T100000Z.db',
      'auth-20261217T100000Z.db',
      'auth-20261218T100000Z.db',
      'events-20261216T100000Z.db',
      'events-20261217T100000Z.db',
      'events-20261218T100000Z.db',
    ]);
  });

  it('leaves unrelated files in the folder alone', async () => {
    await mkdir(backupDir, { recursive: true });
    await writeFile(path.join(backupDir, 'notes.txt'), 'mine');

    await backupDueTargets({ targets, dir: backupDir, keep: 1, now: T0 });
    await backupDueTargets({ targets, dir: backupDir, keep: 1, now: T0 + DAY_MS });

    expect(await files()).toContain('notes.txt');
  });

  it('skips a database that is missing and still backs up the others', async () => {
    await rm(authDb);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });

    expect(await files()).toEqual(['events-20261214T100000Z.db']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('does not leave a half-written file behind when a backup fails', async () => {
    await writeFile(authDb, 'this is not a sqlite database');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    await backupDueTargets({ targets, dir: backupDir, keep: 7, now: T0 });

    expect(await files()).toEqual(['events-20261214T100000Z.db']);
    error.mockRestore();
  });

  it('backs up on start and then checks again every hour', async () => {
    // Only the interval and the clock are faked: the copies are real file I/O.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(T0);
    const until = async (done: () => Promise<boolean>) => {
      for (let i = 0; i < 100 && !(await done()); i++) await new Promise(resolve => setTimeout(resolve, 50));
    };

    const stop = startBackupSchedule({ targets, dir: backupDir, keep: 7 });
    await until(async () => (await readdir(backupDir).catch(() => [])).length === 2);
    expect(await files()).toHaveLength(2);

    // A day later, the next hourly check finds the newest backup stale.
    vi.setSystemTime(T0 + DAY_MS + 3_600_000);
    vi.advanceTimersByTime(3_600_000);
    await until(async () => (await readdir(backupDir)).length >= 4);
    expect((await files()).length).toBeGreaterThanOrEqual(4);

    stop();
  });
});
