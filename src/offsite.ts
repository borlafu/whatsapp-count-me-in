/** Cron entry point: sends today's events backup off the machine. See OPERATIONS.md. */
import { TelegramNotifier } from './notify/TelegramNotifier.js';
import { sendOffsiteBackup } from './offsiteBackup.js';

const read = (key: string): string => process.env[key]?.trim() ?? '';

const botToken = read('NOTIFY_TELEGRAM_BOT_TOKEN');
const chatId = read('NOTIFY_TELEGRAM_CHAT_ID');
if (!botToken || !chatId) {
  console.error('Off-server backup needs NOTIFY_TELEGRAM_BOT_TOKEN and NOTIFY_TELEGRAM_CHAT_ID.');
  process.exit(1);
}

try {
  const sent = await sendOffsiteBackup({
    dir: read('BACKUP_DIR') || 'backups',
    recipient: read('BACKUP_AGE_RECIPIENT'),
    botToken,
    chatId,
  });
  console.log(`${new Date().toISOString()} sent ${sent}`);
} catch (err) {
  const reason = err instanceof Error ? err.message : String(err);
  console.error(`${new Date().toISOString()} off-server backup failed: ${reason}`);
  await new TelegramNotifier({ botToken, chatId }).send({ subject: 'Off-server backup failed', body: reason });
  process.exitCode = 1;
}
