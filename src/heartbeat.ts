import { statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HEARTBEAT_INTERVAL_MS = 30_000;
/** Six missed beats: long enough to ride out a busy tick, short enough to notice a hang. */
export const HEARTBEAT_MAX_AGE_MS = 180_000;

/** Overridable so a container and its HEALTHCHECK can agree on a path anywhere. */
export function heartbeatPath(): string {
  return process.env['HEARTBEAT_FILE'] || path.join(os.tmpdir(), 'whatsapp-count-me-in.heartbeat');
}

function beat(file: string): void {
  try {
    // Writing bumps the modification time, which is all the healthcheck reads.
    writeFileSync(file, String(Date.now()));
  } catch (err) {
    console.error('Failed to write heartbeat:', err);
  }
}

/**
 * Touches `file` now and then every `intervalMs`, for as long as the event loop
 * is running. A hung or dead process stops beating, so the file goes stale.
 * Returns a function that stops it.
 */
export function startHeartbeat(file: string = heartbeatPath(), intervalMs: number = HEARTBEAT_INTERVAL_MS): () => void {
  beat(file);
  const handle = setInterval(() => beat(file), intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}

/** True when the file exists and was written within `maxAgeMs`. */
export function isHeartbeatFresh(file: string, maxAgeMs: number): boolean {
  try {
    return Date.now() - statSync(file).mtimeMs <= maxAgeMs;
  } catch {
    return false;
  }
}
