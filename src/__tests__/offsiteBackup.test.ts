import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sendOffsiteBackup, type OffsiteBackupOptions } from '../offsiteBackup.js';

const NOW = Date.parse('2026-12-14T10:00:00.000Z');

describe('off-server backup', () => {
  let dir: string;
  const fetchFn = vi.fn<typeof fetch>();
  const encrypt = vi.fn(async () => Buffer.from('ciphertext'));

  const send = (overrides: Partial<OffsiteBackupOptions> = {}) =>
    sendOffsiteBackup({
      dir, recipient: 'age1example', botToken: 'token', chatId: '42', now: NOW, encrypt, fetchFn, ...overrides,
    });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'offsite-test-'));
    fetchFn.mockReset().mockResolvedValue(new Response('{"ok":true}'));
    encrypt.mockClear();
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  const addBackup = (name: string) => writeFile(path.join(dir, name), 'plaintext');

  it('sends only the newest events backup, encrypted', async () => {
    await addBackup('events-20261213T090000Z.db');
    await addBackup('events-20261214T090000Z.db');
    await addBackup('auth-20261214T093000Z.db');

    await expect(send()).resolves.toBe('events-20261214T090000Z.db.age');

    expect(encrypt).toHaveBeenCalledWith(path.join(dir, 'events-20261214T090000Z.db'), 'age1example');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.telegram.org/bottoken/sendDocument');
    const form = init!.body as FormData;
    expect(form.get('chat_id')).toBe('42');
    const file = form.get('document') as File;
    expect(file.name).toBe('events-20261214T090000Z.db.age');
    expect(await file.text()).toBe('ciphertext');
  });

  it('fails when there is no backup', async () => {
    await expect(send()).rejects.toThrow('No events backup');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fails when backups have stopped', async () => {
    await addBackup('events-20261212T090000Z.db');
    await expect(send()).rejects.toThrow('stopped writing backups');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refuses anything but a public key, without repeating it', async () => {
    await addBackup('events-20261214T090000Z.db');
    const error = await send({ recipient: 'AGE-SECRET-KEY-1SECRET' }).catch((err: Error) => err);
    expect((error as Error).message).not.toContain('SECRET-KEY');
    expect(encrypt).not.toHaveBeenCalled();
  });

  it('never uploads when encryption fails', async () => {
    await addBackup('events-20261214T090000Z.db');
    await expect(send({ encrypt: async () => { throw new Error('spawn age ENOENT'); } })).rejects.toThrow('ENOENT');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reports a refusal from Telegram', async () => {
    await addBackup('events-20261214T090000Z.db');
    fetchFn.mockResolvedValue(new Response('{"description":"chat not found"}', { status: 400 }));
    await expect(send()).rejects.toThrow('chat not found');
  });
});
