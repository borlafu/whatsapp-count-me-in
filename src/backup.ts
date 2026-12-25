import { chmod, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';

const BACKUP_INTERVAL_MS = 24 * 60 * 60_000;
const CHECK_INTERVAL_MS = 60 * 60_000;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

export interface BackupTarget {
  /** Used in the file name, e.g. `events` gives `events-20261214T100000Z.db`. */
  name: string;
  source: string;
}

export interface BackupOptions {
  targets: BackupTarget[];
  dir: string;
  /** Backups kept per database; older ones are deleted. */
  keep: number;
  now?: number;
}

const stamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Inverse of `stamp`, or null when the name is not one of ours. */
function parseBackupTime(file: string, name: string): number | null {
  const match = new RegExp(`^${name}-(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})Z\\.db$`).exec(file);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
}

/** This database's backups, newest first. */
export async function listBackups(dir: string, name: string): Promise<Array<{ file: string; at: number }>> {
  const files = await readdir(dir);
  return files
    .map(file => ({ file, at: parseBackupTime(file, name) }))
    .filter((b): b is { file: string; at: number } => b.at !== null)
    .sort((a, b) => b.at - a.at);
}

async function copyDatabase(source: string, destination: string): Promise<void> {
  const tmp = `${destination}.tmp`;
  // A second connection: SQLite's online backup reads a consistent snapshot,
  // WAL included, while the bot keeps writing through its own connection.
  const db = new Database(source, { fileMustExist: true });
  try {
    await db.backup(tmp);
    await chmod(tmp, FILE_MODE);
    // Renamed only once complete, so a crash never leaves a truncated backup that looks real.
    await rename(tmp, destination);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  } finally {
    db.close();
  }
}

/**
 * Backs up every database whose newest backup is at least a day old, then
 * prunes each down to `keep`. A failure on one database is logged and does not
 * stop the others.
 */
export async function backupDueTargets({ targets, dir, keep, now = Date.now() }: BackupOptions): Promise<void> {
  // The auth copy holds the WhatsApp session keys: owner-only, like the live file.
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  await chmod(dir, DIR_MODE);

  for (const { name, source } of targets) {
    try {
      const [newest] = await listBackups(dir, name);
      if (newest && now - newest.at < BACKUP_INTERVAL_MS) continue;

      try {
        await copyDatabase(source, path.join(dir, `${name}-${stamp(now)}.db`));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'SQLITE_CANTOPEN' || /does not exist|unable to open/i.test(String((err as Error).message))) {
          console.warn(`Backup skipped: ${name} database not found at ${source}.`);
          continue;
        }
        throw err;
      }

      for (const old of (await listBackups(dir, name)).slice(keep)) {
        await rm(path.join(dir, old.file), { force: true });
      }
    } catch (err) {
      console.error(`Backup of the ${name} database failed:`, err);
    }
  }
}

/**
 * Runs a backup check now and then hourly, so a bot that restarts often still
 * gets its daily copy. Returns a function that stops it.
 */
export function startBackupSchedule(options: Omit<BackupOptions, 'now'>): () => void {
  let isRunning = false;
  const run = async () => {
    if (isRunning) return;
    isRunning = true;
    try {
      await backupDueTargets(options);
    } catch (err) {
      console.error('Scheduled backup failed:', err);
    } finally {
      isRunning = false;
    }
  };
  void run();
  const handle = setInterval(() => void run(), CHECK_INTERVAL_MS);
  handle.unref();
  return () => clearInterval(handle);
}
