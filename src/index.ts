import {
  makeWASocket,
  fetchLatestWaWebVersion,
  jidNormalizedUser,
  type AuthenticationState,
  type WAMessage,
  type WASocket,
  type Contact,
} from '@whiskeysockets/baileys';
import path from 'node:path';
import pino from 'pino';
import { DatabaseManager } from './Database.js';
import { EventService } from './EventService.js';
import { CommandHandler } from './CommandHandler.js';
import { sendText } from './buttons.js';
import { rememberMemberName } from './memberNames.js';
import { Scheduler, DEFAULT_PROMOTION_TTL_MS } from './Scheduler.js';
import { ConnectionManager } from './connection/ConnectionManager.js';
import { createAuthStateProvider, type ClosableAuthStateProvider } from './connection/sqliteAuth.js';
import { startBackupSchedule } from './backup.js';
import { startHeartbeat } from './heartbeat.js';
import { createNotifierFromEnv, NotifierConfigError } from './notify/config.js';
import type { Notifier } from './notify/Notifier.js';

const AUTH_DIR = '.auth_info_baileys';
const DEFAULT_BACKUP_KEEP = 7;
const PHONE_NUMBER_PATTERN = /^\d{8,15}$/;

/** Reads WA_PHONE_NUMBER, which enables pairing-code delivery alongside the QR code. */
function readPhoneNumber(): string | undefined {
  const raw = process.env['WA_PHONE_NUMBER']?.replace(/[\s+()-]/g, '') ?? '';
  if (!raw) return undefined;
  if (!PHONE_NUMBER_PATTERN.test(raw)) {
    // The value itself is not logged: logs/out.log is not the place for it.
    console.warn(
      'WA_PHONE_NUMBER is not a plain international number (8-15 digits, country code, no "+"). ' +
        'Pairing codes are disabled; QR codes will still be sent.',
    );
    return undefined;
  }
  return raw;
}

/**
 * Reads PROMOTION_TIMEOUT_HOURS: how long a freed spot waits for its offered
 * person. Unset uses DEFAULT_PROMOTION_TTL_MS; 0 turns expiry off.
 */
function readPromotionTimeoutMs(): number {
  const raw = process.env['PROMOTION_TIMEOUT_HOURS']?.trim();
  if (!raw) return DEFAULT_PROMOTION_TTL_MS;
  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours < 0) {
    console.warn('PROMOTION_TIMEOUT_HOURS must be a number of hours (0 disables); using the default.');
    return DEFAULT_PROMOTION_TTL_MS;
  }
  return hours * 3_600_000;
}

/**
 * Reads BACKUP_KEEP: how many daily backups of each database to keep.
 * Unset means 7; 0 turns backups off.
 */
function readBackupKeep(): number {
  const raw = process.env['BACKUP_KEEP']?.trim();
  if (!raw) return DEFAULT_BACKUP_KEEP;
  const keep = Number(raw);
  if (!Number.isInteger(keep) || keep < 0) {
    console.warn(`BACKUP_KEEP must be a whole number (0 disables); using ${DEFAULT_BACKUP_KEEP}.`);
    return DEFAULT_BACKUP_KEEP;
  }
  return keep;
}

class WhatsAppBot {
  private db: DatabaseManager;
  private eventService: EventService;
  private commandHandler: CommandHandler;
  private contactNames: Map<string, string>;
  private scheduler: Scheduler | null = null;
  private connection: ConnectionManager;
  private authState: ClosableAuthStateProvider;
  private stopHeartbeat: (() => void) | null = null;
  private stopBackups: (() => void) | null = null;

  constructor(private notifier: Notifier, hasRemoteChannels: boolean) {
    this.db = new DatabaseManager();
    this.contactNames = new Map(this.db.getMemberNames());
    this.eventService = new EventService(this.db);
    this.commandHandler = new CommandHandler(this.eventService, this.db, this.contactNames);

    this.authState = createAuthStateProvider(AUTH_DIR);
    this.connection = new ConnectionManager({
      authState: this.authState,
      createSocket: state => this.createSocket(state),
      wireAppEvents: sock => this.wireAppEvents(sock),
      onOpen: sock => this.startScheduler(sock),
      onClose: () => this.stopScheduler(),
      notifier: this.notifier,
      phoneNumber: readPhoneNumber(),
      hasRemoteChannels,
    });
  }

  start(): Promise<void> {
    this.stopHeartbeat = startHeartbeat();
    const keep = readBackupKeep();
    if (keep > 0) {
      this.stopBackups = startBackupSchedule({
        targets: [
          { name: 'events', source: path.join(process.cwd(), 'events.db') },
          { name: 'auth', source: path.join(AUTH_DIR, 'auth.db') },
        ],
        dir: process.env['BACKUP_DIR']?.trim() || 'backups',
        keep,
      });
    }
    return this.connection.start();
  }

  /** Closes the socket and both databases so a stop never lands mid-write. */
  async stop(): Promise<void> {
    this.stopHeartbeat?.();
    this.stopBackups?.();
    await this.connection.stop();
    this.stopScheduler();
    this.authState.close();
    this.db.close();
  }

  private async createSocket(auth: AuthenticationState): Promise<WASocket> {
    // WhatsApp rejects outdated clients with 405, and the version pinned in
    // Baileys' repo lags behind, so ask web.whatsapp.com for the live one.
    // Never throws: falls back to the bundled version on failure.
    const { version, isLatest, error } = await fetchLatestWaWebVersion();
    if (!isLatest) console.error('Could not fetch the live WhatsApp Web version; using the bundled one:', error);
    return makeWASocket({
      version,
      // Warnings and errors only: silent hid every Baileys problem from the logs.
      logger: pino({ level: 'warn' }),
      // Stay offline so a phone sharing this account still gets its notifications.
      markOnlineOnConnect: false,
      auth,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });
  }

  private wireAppEvents(sock: WASocket): void {
    sock.ev.on('contacts.upsert', contacts => {
      for (const c of contacts) this.rememberContact(c);
    });

    sock.ev.on('contacts.update', updates => {
      for (const c of updates) this.rememberContact(c);
    });

    sock.ev.on('messages.upsert', async m => {
      if (m.type !== 'notify') return;
      for (const msg of m.messages) {
        if (!msg.message) continue;
        await this.commandHandler.handleCommand(msg as WAMessage, sock);
      }
    });
  }

  /** Stores a contact's public name under every id WhatsApp may use for them. */
  private rememberContact(c: Partial<Contact>): void {
    if (!c.notify) return;
    for (const id of [c.id, c.lid, c.phoneNumber]) {
      if (id) rememberMemberName(this.contactNames, this.db, jidNormalizedUser(id), c.notify);
    }
  }

  private startScheduler(sock: WASocket): void {
    this.scheduler = new Scheduler(
      this.db,
      this.eventService,
      (chatId, text, mentions, buttons, plainHint) => sendText(sock, chatId, { text, mentions, buttons, plainHint }),
      chatId => this.db.getLocale(chatId),
      Date.now,
      readPromotionTimeoutMs(),
      this.contactNames,
    );
    this.scheduler.start();
  }

  private stopScheduler(): void {
    this.scheduler?.stop();
    this.scheduler = null;
  }
}

const CRASH_ALERT_TIMEOUT_MS = 10_000;

function installCrashHandlers(notifier: Notifier): void {
  let isReporting = false;

  const report = (label: string, err: unknown) => {
    console.error(`${label}:`, err);
    // A second error while the first is being reported must not race the exit.
    if (isReporting) return;
    isReporting = true;

    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    const alert = notifier
      .send({ subject: 'WhatsApp bot crashed', body: `${label}:\n\n${detail}` })
      .catch(sendErr => console.error('Failed to report crash:', sendErr));
    // Not unref'd: the timer has to hold the loop open, otherwise a hanging
    // channel lets Node exit on its own with code 0 and PM2 sees a clean stop.
    const timeout = new Promise(resolve => setTimeout(resolve, CRASH_ALERT_TIMEOUT_MS));
    Promise.race([alert, timeout]).finally(() => process.exit(1));
  };

  process.on('unhandledRejection', reason => report('Unhandled promise rejection', reason));
  process.on('uncaughtException', err => report('Uncaught exception', err));
}

let notifier: Notifier;
let hasRemoteChannels: boolean;
try {
  ({ notifier, hasRemoteChannels } = createNotifierFromEnv());
} catch (err) {
  if (err instanceof NotifierConfigError) {
    console.error(`Invalid alert configuration: ${err.message}`);
    process.exit(1);
  }
  throw err;
}

installCrashHandlers(notifier);

const bot = new WhatsAppBot(notifier, hasRemoteChannels);

const SHUTDOWN_TIMEOUT_MS = 10_000;
let isShuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`${signal} received, shutting down.`);
    // A hung socket close must not keep `docker stop` waiting for its SIGKILL.
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    bot.stop().then(
      () => process.exit(0),
      err => { console.error('Error during shutdown:', err); process.exit(1); },
    );
  });
}
bot.start().catch(err => {
  console.error('Unexpected error during startup:', err);
  process.exit(1);
});
