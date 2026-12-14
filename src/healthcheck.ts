/**
 * Docker HEALTHCHECK entry point: exits 0 while the bot's heartbeat is fresh.
 * Deliberately imports nothing heavy, so a check costs milliseconds.
 */
import { HEARTBEAT_MAX_AGE_MS, heartbeatPath, isHeartbeatFresh } from './heartbeat.js';

process.exit(isHeartbeatFresh(heartbeatPath(), HEARTBEAT_MAX_AGE_MS) ? 0 : 1);
