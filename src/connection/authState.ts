import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * Empties the Baileys auth folder so the next connection starts a fresh pairing.
 *
 * The folder itself stays: in Docker it is usually a bind mount, and removing a
 * mount point fails with EBUSY.
 *
 * Guarded on purpose: this is an unrecoverable delete driven by remote input
 * (a disconnect status code), so the target must be a relative-resolving path
 * inside the working directory and never the working directory itself.
 */
export async function wipeAuthState(dir: string, cwd: string = process.cwd()): Promise<void> {
  const trimmed = dir.trim();
  if (!trimmed) {
    throw new Error('Refusing to wipe auth state: empty path.');
  }

  const root = path.resolve(cwd);
  const target = path.resolve(root, trimmed);
  if (target === root || !target.startsWith(root + path.sep)) {
    throw new Error(`Refusing to wipe auth state outside the working directory: ${target}`);
  }

  const entries = await readdir(target).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  await Promise.all(entries.map(entry => rm(path.join(target, entry), { recursive: true, force: true })));
  // Leave the folder behind, but make sure it exists for the next load.
  await mkdir(target, { recursive: true });
}
