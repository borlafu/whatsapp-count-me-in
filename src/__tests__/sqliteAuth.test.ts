import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { useMultiFileAuthState } from '@whiskeysockets/baileys';
import { createAuthStateProvider } from '../connection/sqliteAuth.js';
import type { Notifier } from '../notify/Notifier.js';

const AUTH = '.auth_info_baileys';

describe('createAuthStateProvider', () => {
  let root: string;
  let authDir: string;
  let alerts: Array<{ subject: string; body: string }>;
  let notifier: Notifier;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'sqlite-auth-test-'));
    authDir = path.join(root, AUTH);
    alerts = [];
    notifier = { send: vi.fn(async a => { alerts.push(a); }) } as unknown as Notifier;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const provider = () => createAuthStateProvider(AUTH, notifier, root);
  const names = async () => (await readdir(authDir)).sort();

  /** Builds a folder exactly as the previous release wrote it. */
  async function seedLegacy(): Promise<{ noiseKey: unknown }> {
    await mkdir(authDir, { recursive: true });
    const legacy = await useMultiFileAuthState(authDir);
    await legacy.state.keys.set({ 'pre-key': { '5': { z: 5 }, '6': { z: 6 } }, session: { 'a:1': { q: 1 } } });
    await legacy.saveCreds();
    return { noiseKey: legacy.state.creds.noiseKey };
  }

  it('starts a fresh install with an auth.db and no legacy folder', async () => {
    const p = provider();
    const { state } = await p.load();

    expect(state.creds.registered).toBe(false);
    expect(await names()).toContain('auth.db');
    expect(await names()).not.toContain('legacy-multifile');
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

  it('migrates a legacy multi-file folder and moves the old files aside', async () => {
    const { noiseKey } = (await seedLegacy()) as { noiseKey: { private: Uint8Array } };
    const p = provider();

    const { state } = await p.load();

    expect(Buffer.from(state.creds.noiseKey.private).equals(Buffer.from(noiseKey.private))).toBe(true);
    expect((await state.keys.get('pre-key', ['5', '6']))['6']).toEqual({ z: 6 });
    expect((await state.keys.get('session', ['a-1']))['a-1'] ?? (await state.keys.get('session', ['a:1']))['a:1']).toEqual({ q: 1 });
    const top = await names();
    expect(top).toContain('auth.db');
    expect(top).toContain('legacy-multifile');
    expect(top).not.toContain('creds.json');
    expect(await readdir(path.join(authDir, 'legacy-multifile'))).toContain('creds.json');
    expect(alerts).toHaveLength(0);
    p.close();
  });

  it('does not migrate twice: a second start reads auth.db', async () => {
    await seedLegacy();
    const first = provider();
    await first.load();
    first.close();

    const second = provider();
    const { state } = await second.load();

    expect((await state.keys.get('pre-key', ['5']))['5']).toEqual({ z: 5 });
    expect(alerts).toHaveLength(0);
    second.close();
  });

  it('falls back to the legacy store and alerts when migration cannot complete', async () => {
    await seedLegacy();
    // A file where the parking folder should go makes the last migration step fail.
    await writeFile(path.join(authDir, 'legacy-multifile'), 'in the way');
    const p = provider();

    const { state } = await p.load();

    expect(state.creds.noiseKey).toBeDefined();
    expect(await names()).toContain('creds.json');
    expect(await names()).not.toContain('auth.db');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.subject).toMatch(/auth/i);
    p.close();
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
});
