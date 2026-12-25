import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { listBackups } from './backup.js';

/** The bot backs up daily and checks hourly, so anything older means backups stopped. */
const MAX_BACKUP_AGE_MS = 36 * 60 * 60_000;
/** The largest file a Telegram bot may send. */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 60_000;

export type Encrypt = (file: string, recipient: string) => Promise<Buffer>;

export interface OffsiteBackupOptions {
  dir: string;
  /** age public key. The private key never touches this machine. */
  recipient: string;
  botToken: string;
  chatId: string;
  now?: number;
  encrypt?: Encrypt;
  fetchFn?: typeof fetch;
}

const encryptWithAge: Encrypt = async (file, recipient) => {
  const { stdout } = await promisify(execFile)('age', ['--recipient', recipient, file], {
    encoding: 'buffer',
    maxBuffer: MAX_UPLOAD_BYTES + 1024 * 1024,
  });
  return stdout;
};

/**
 * Sends the newest events.db backup, encrypted, to the Telegram chat. The
 * WhatsApp session is left out on purpose: re-linking is cheaper than guarding
 * its keys off the machine. Returns the name of the file sent.
 */
export async function sendOffsiteBackup({
  dir, recipient, botToken, chatId, now = Date.now(), encrypt = encryptWithAge, fetchFn = fetch,
}: OffsiteBackupOptions): Promise<string> {
  // Not echoed: a private key pasted here by mistake must not reach the log or the alert.
  if (!recipient.startsWith('age1')) {
    throw new Error('BACKUP_AGE_RECIPIENT must be an age public key, which starts with "age1".');
  }

  const [newest] = await listBackups(dir, 'events');
  if (!newest) throw new Error(`No events backup found in ${dir}.`);
  if (now - newest.at > MAX_BACKUP_AGE_MS) {
    throw new Error(`The newest events backup is ${newest.file}: the bot has stopped writing backups.`);
  }

  const encrypted = await encrypt(path.join(dir, newest.file), recipient);
  if (encrypted.length > MAX_UPLOAD_BYTES) {
    throw new Error(`${newest.file} is over Telegram's 50 MB limit once encrypted.`);
  }

  const name = `${newest.file}.age`;
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('document', new Blob([new Uint8Array(encrypted)]), name);
  form.append('disable_notification', 'true');
  const response = await fetchFn(`https://api.telegram.org/bot${botToken}/sendDocument`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  if (!response.ok) {
    const description = await response.text().catch(() => '');
    throw new Error(`sendDocument responded ${response.status}: ${description.slice(0, 200)}`);
  }
  return name;
}
