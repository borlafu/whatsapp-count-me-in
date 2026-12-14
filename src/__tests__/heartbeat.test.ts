import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isHeartbeatFresh, startHeartbeat } from '../heartbeat.js';

describe('heartbeat', () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'heartbeat-test-'));
    file = path.join(dir, 'beat');
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  const MAX_AGE_MS = 180_000;

  it('is healthy right after the bot has written a beat', () => {
    const stop = startHeartbeat(file);
    expect(existsSync(file)).toBe(true);
    expect(isHeartbeatFresh(file, MAX_AGE_MS)).toBe(true);
    stop();
  });

  it('is unhealthy when the file does not exist (bot never started)', () => {
    expect(isHeartbeatFresh(file, MAX_AGE_MS)).toBe(false);
  });

  it('is unhealthy when the last beat is older than the allowed age (bot hung)', async () => {
    await writeFile(file, '');
    const old = new Date(Date.now() - MAX_AGE_MS - 5_000);
    await utimes(file, old, old);

    expect(isHeartbeatFresh(file, MAX_AGE_MS)).toBe(false);
  });

  it('keeps beating on an interval until stopped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const stop = startHeartbeat(file, 30_000);
    const first = Date.now();
    await utimes(file, new Date(first - 600_000), new Date(first - 600_000));
    expect(isHeartbeatFresh(file, MAX_AGE_MS)).toBe(false);

    vi.advanceTimersByTime(30_000);
    expect(isHeartbeatFresh(file, MAX_AGE_MS)).toBe(true);

    stop();
    await utimes(file, new Date(Date.now() - 600_000), new Date(Date.now() - 600_000));
    vi.advanceTimersByTime(120_000);
    expect(isHeartbeatFresh(file, MAX_AGE_MS)).toBe(false);
  });
});
