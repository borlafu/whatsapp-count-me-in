import type { Notifier } from './Notifier.js';
import { CompositeNotifier } from './CompositeNotifier.js';
import { ConsoleNotifier } from './ConsoleNotifier.js';
import { TelegramNotifier } from './TelegramNotifier.js';

export class NotifierConfigError extends Error {}

type Env = Record<string, string | undefined>;

function read(env: Env, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

function requireAll(env: Env, keys: string[], channel: string): void {
  const missing = keys.filter(key => !read(env, key));
  if (missing.length > 0) {
    throw new NotifierConfigError(
      `${channel} alerts are partially configured. Missing: ${missing.join(', ')}. ` +
        `Set all of them or none.`,
    );
  }
}

function buildTelegram(env: Env): Notifier | null {
  const token = read(env, 'NOTIFY_TELEGRAM_BOT_TOKEN');
  const chatId = read(env, 'NOTIFY_TELEGRAM_CHAT_ID');
  if (!token && !chatId) return null;

  requireAll(env, ['NOTIFY_TELEGRAM_BOT_TOKEN', 'NOTIFY_TELEGRAM_CHAT_ID'], 'Telegram');
  return new TelegramNotifier({ botToken: token!, chatId: chatId! });
}

const REMOVED_EMAIL_KEYS = [
  'NOTIFY_SMTP_HOST',
  'NOTIFY_SMTP_USER',
  'NOTIFY_SMTP_PASS',
  'NOTIFY_EMAIL_FROM',
  'NOTIFY_EMAIL_TO',
];

export interface NotifierSetup {
  notifier: Notifier;
  /** True when at least one channel besides the process log (Telegram) is configured. */
  hasRemoteChannels: boolean;
}

/**
 * Builds the notifier from environment variables, validating at startup so a
 * half-configured channel fails fast instead of silently swallowing alerts.
 * The console channel is always included; Telegram is optional.
 */
export function createNotifierFromEnv(env: Env = process.env): NotifierSetup {
  const remote = [buildTelegram(env)].filter((c): c is Notifier => c !== null);

  if (REMOVED_EMAIL_KEYS.some(key => read(env, key))) {
    console.warn('Email alerts were removed; the NOTIFY_SMTP_* / NOTIFY_EMAIL_* settings are ignored. Use Telegram.');
  }
  if (remote.length === 0) {
    console.warn(
      'No remote alert channel configured (Telegram). Re-link instructions will only be ' +
        'printed to the log. See .env.example.',
    );
  }
  return {
    notifier: new CompositeNotifier([new ConsoleNotifier(), ...remote]),
    hasRemoteChannels: remote.length > 0,
  };
}
