import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { useSqliteAuthState } from '@whiskeysockets/baileys';
import type { AuthStateProvider } from './ConnectionManager.js';
import { wipeAuthState } from './authState.js';

const DB_FILE = 'auth.db';
const LEGACY_CREDS_FILE = 'creds.json';

export interface ClosableAuthStateProvider extends AuthStateProvider {
  /** Releases the SQLite handle. Safe to call more than once. */
  close(): void;
}

/**
 * Auth storage on Baileys' SQLite store: one `auth.db` inside the auth folder.
 *
 * `load()` runs on every reconnect, so it closes the previous handle first.
 * Files from the old multi-file store are never read: they are reported once so
 * a skipped upgrade is not mistaken for a lost session.
 */
export function createAuthStateProvider(dir: string, cwd: string = process.cwd()): ClosableAuthStateProvider {
  const authDir = path.resolve(cwd, dir);
  let closeCurrent: (() => void) | null = null;
  let hasWarnedAboutLegacyFiles = false;

  const release = () => {
    const close = closeCurrent;
    closeCurrent = null;
    close?.();
  };

  async function warnAboutLegacyFiles(): Promise<void> {
    if (hasWarnedAboutLegacyFiles) return;
    const hasLegacyCreds = await access(path.join(authDir, LEGACY_CREDS_FILE)).then(() => true, () => false);
    if (!hasLegacyCreds) return;
    hasWarnedAboutLegacyFiles = true;
    console.warn(
      `Found ${LEGACY_CREDS_FILE} from the old multi-file auth store in ${authDir}. It is not used: ` +
        `the session comes from ${DB_FILE}. To carry an old session over, start the bot once on ` +
        'a release that still migrates it (see OPERATIONS.md); otherwise it will ask you to pair again.',
    );
  }

  return {
    async load() {
      release();
      await mkdir(authDir, { recursive: true });
      await warnAboutLegacyFiles();
      const { state, saveCreds, close } = await useSqliteAuthState({ dbPath: path.join(authDir, DB_FILE) });
      closeCurrent = close;
      return { state, saveCreds };
    },

    async wipe() {
      release();
      await wipeAuthState(dir, cwd);
    },

    close: release,
  };
}
