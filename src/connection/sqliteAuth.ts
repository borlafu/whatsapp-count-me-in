import { access, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  migrateAuthState,
  useMultiFileAuthState,
  useSqliteAuthState,
  type AuthenticationState,
} from '@whiskeysockets/baileys';
import type { Notifier } from '../notify/Notifier.js';
import type { AuthStateProvider } from './ConnectionManager.js';
import { wipeAuthState } from './authState.js';

const DB_FILE = 'auth.db';
const LEGACY_CREDS_FILE = 'creds.json';
const LEGACY_DIR = 'legacy-multifile';

type LoadedAuth = Awaited<ReturnType<AuthStateProvider['load']>>;

export interface ClosableAuthStateProvider extends AuthStateProvider {
  /** Releases the SQLite handle. Safe to call more than once. */
  close(): void;
}

const exists = (target: string) => access(target).then(() => true, () => false);

/** The DB plus its WAL/SHM sidecars. */
const removeDb = (dir: string) =>
  Promise.all(['', '-wal', '-shm'].map(suffix => rm(path.join(dir, DB_FILE + suffix), { recursive: true, force: true })));

/**
 * Auth storage on Baileys' SQLite store (`useMultiFileAuthState` is deprecated
 * upstream as not production-grade).
 *
 * The first start after upgrading copies the old multi-file folder into
 * `auth.db`, verifies the copy, and moves the old files into `legacy-multifile/`
 * (never deletes them). If the copy cannot be completed, the bot keeps running
 * on the old store and alerts the operator, so an upgrade can never log the
 * bot out.
 */
export function createAuthStateProvider(
  dir: string,
  notifier: Notifier,
  cwd: string = process.cwd(),
): ClosableAuthStateProvider {
  const authDir = path.resolve(cwd, dir);
  let closeCurrent: (() => void) | null = null;
  let hasAlertedAboutFallback = false;

  const release = () => {
    const close = closeCurrent;
    closeCurrent = null;
    close?.();
  };

  async function openSqlite(): Promise<LoadedAuth & { close: () => void }> {
    const { state, saveCreds, close } = await useSqliteAuthState({ dbPath: path.join(authDir, DB_FILE) });
    return { state, saveCreds, close };
  }

  /** Copies the legacy folder into a fresh auth.db and parks the old files. */
  async function migrateLegacy(): Promise<LoadedAuth> {
    // creds.json still being here means a migration never finished: start clean.
    await removeDb(authDir);
    const legacy = await useMultiFileAuthState(authDir);
    const target = await openSqlite();
    try {
      const result = await migrateAuthState({ from: legacy.state, to: target.state, verify: true });
      if (!result.verified) {
        throw new Error(`verification failed: ${result.warnings.join('; ') || 'no details'}`);
      }
      await target.saveCreds();
    } finally {
      target.close();
    }

    // Reopen from disk: what we hand to Baileys must be what was persisted.
    const reopened = await openSqlite();
    if (reopened.state.creds.registered !== legacy.state.creds.registered) {
      reopened.close();
      throw new Error('persisted credentials differ from the legacy ones');
    }

    await parkLegacyFiles();
    closeCurrent = reopened.close;
    return reopened;
  }

  /** creds.json goes first: its absence is what marks the migration as complete. */
  async function parkLegacyFiles(): Promise<void> {
    const parked = path.join(authDir, LEGACY_DIR);
    await mkdir(parked, { recursive: true });
    await rename(path.join(authDir, LEGACY_CREDS_FILE), path.join(parked, LEGACY_CREDS_FILE));
    const keep = new Set([LEGACY_DIR, DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]);
    for (const entry of await readdir(authDir)) {
      if (!keep.has(entry)) await rename(path.join(authDir, entry), path.join(parked, entry));
    }
  }

  async function alertFallback(err: unknown): Promise<void> {
    console.error('Auth migration to SQLite failed; staying on the legacy multi-file store:', err);
    if (hasAlertedAboutFallback) return;
    hasAlertedAboutFallback = true;
    const detail = err instanceof Error ? err.message : String(err);
    await notifier
      .send({
        subject: 'WhatsApp bot: auth migration to SQLite failed',
        body:
          'The bot is still running on the old auth files, so the session is unaffected. ' +
          'The migration will be retried on the next restart.\n\n' +
          `Error: ${detail}`,
      })
      .catch(sendErr => console.error('Failed to send migration alert:', sendErr));
  }

  return {
    async load() {
      release();
      await mkdir(authDir, { recursive: true });

      if (!(await exists(path.join(authDir, LEGACY_CREDS_FILE)))) {
        const sqlite = await openSqlite();
        closeCurrent = sqlite.close;
        return sqlite;
      }

      try {
        return await migrateLegacy();
      } catch (err) {
        await removeDb(authDir).catch(() => {});
        await alertFallback(err);
        return useMultiFileAuthState(authDir) as Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }>;
      }
    },

    async wipe() {
      release();
      await wipeAuthState(dir, cwd);
    },

    close: release,
  };
}
