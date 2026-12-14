import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAuthStateProvider } from '../connection/sqliteAuth.js';

const AUTH = '.auth_info_baileys';

describe('createAuthStateProvider', () => {
  let root: string;
  let authDir: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'sqlite-auth-test-'));
    authDir = path.join(root, AUTH);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  const provider = () => createAuthStateProvider(AUTH, root);
  const names = async () => (await readdir(authDir)).sort();

  it('starts a fresh install with an auth.db', async () => {
    const p = provider();
    const { state } = await p.load();

    expect(state.creds.registered).toBe(false);
    expect(await names()).toContain('auth.db');
    p.close();
  });

  it('keeps credentials and keys across a reopen', async () => {
    const first = provider();
    const a = await first.load();
    await a.state.keys.set({ 'pre-key': { '1': { a: 1 } } });
    await a.saveCreds();
    const noiseKey = a.state.creds.noiseKey;
    first.close();

    const second = provider();
    const b = await second.load();

    expect(Buffer.from(b.state.creds.noiseKey.private).equals(Buffer.from(noiseKey.private))).toBe(true);
    expect((await b.state.keys.get('pre-key', ['1']))['1']).toEqual({ a: 1 });
    second.close();
  });

  it('closes the previous handle when load() runs again (reconnect)', async () => {
    const p = provider();
    const a = await p.load();
    await p.load();

    // A closed better-sqlite3 handle throws on use.
    await expect(a.state.keys.set({ 'pre-key': { '9': { a: 9 } } })).rejects.toThrow();
    p.close();
  });

  it('wipe() closes the handle and leaves an empty folder', async () => {
    const p = provider();
    await p.load();
    await writeFile(path.join(authDir, 'stray.txt'), 'x');

    await p.wipe();

    expect(await names()).toEqual([]);
  });

  it('close() is safe to call twice', async () => {
    const p = provider();
    await p.load();
    p.close();
    expect(() => p.close()).not.toThrow();
  });

  describe('files from the old multi-file store', () => {
    async function seedLegacyCreds() {
      await mkdir(authDir, { recursive: true });
      await writeFile(path.join(authDir, 'creds.json'), '{}');
    }

    it('warns once that they are not used, and leaves them alone', async () => {
      await seedLegacyCreds();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const p = provider();

      await p.load();
      await p.load();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('creds.json');
      expect(await names()).toContain('creds.json');
      p.close();
    });

    it('stays quiet when there is nothing left over', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const p = provider();

      await p.load();

      expect(warn).not.toHaveBeenCalled();
      p.close();
    });
  });
});
