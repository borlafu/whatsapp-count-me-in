import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { getInteractiveResponse, jidNormalizedUser } from '@whiskeysockets/baileys';
import type { DatabaseManager } from './Database.js';
import { t } from './i18n.js';
import { parseButtonId } from './buttons.js';
import { CommandParser } from './CommandParser.js';
import { commandSpec } from './commandSpecs.js';
import type { EventService } from './EventService.js';
import { rememberMemberName } from './memberNames.js';
import type { Deps } from './commands/deps.js';
import { safeReply } from './commands/replies.js';
import { collectBotJids, collectMentions } from './commands/mentions.js';
import { handleCreate, handleReschedule, handleRepeat, handleRename, handleResize, handleCancel, handleConclude, handleGroups } from './commands/eventAdmin.js';
import { handleLang, handleAutoRepeat, handleAutoGroup, handleReminders } from './commands/settings.js';
import { handleJoin, handleInvite, handleLeave, handleStatus } from './commands/participation.js';
import { handleStats, handleResult, handleMedals } from './commands/boards.js';
import { handleTap, handlePrivateTap } from './commands/buttonTaps.js';

/** Reads each message and routes it to the command in src/commands that runs it. */
export class CommandHandler {
  private deps: Deps;

  constructor(eventService: EventService, db: DatabaseManager, contactNames: Map<string, string> = new Map()) {
    this.deps = { eventService, db, contactNames };
  }

  async handleCommand(msg: WAMessage, sock: WASocket) {
    try {
      if (!msg.key) return;
      const chatId = msg.key.remoteJid;
      if (!chatId) return;
      // Outside groups the bot only answers the buttons of its private menu.
      if (!chatId.endsWith('@g.us')) return await handlePrivateTap(this.deps, msg, chatId, sock);


      let senderId = msg.key.participant;
      if (msg.key.fromMe) {
        senderId = sock.user?.id;
      }
      if (!senderId) return;

      senderId = jidNormalizedUser(senderId);
      this.rememberName(msg, senderId);
      const userName: string = msg.pushName || senderId.split('@')[0] || 'Unknown';

      const tap = parseButtonId(getInteractiveResponse(msg)?.id);
      if (tap) return await handleTap(this.deps, msg, chatId, senderId, userName, tap, sock);

      const body = (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').trim();
      const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
      const mentionedJids = (contextInfo?.mentionedJid ?? []).map(jidNormalizedUser);
      const quotedAuthor = contextInfo?.participant ? jidNormalizedUser(contextInfo.participant) : undefined;

      // Ordinary chatter leaves before any parsing: a group sees far more of it
      // than commands, and this bot is built to stay small.
      const couldBeCommand = body.startsWith('!') || mentionedJids.length > 0 || !!quotedAuthor;
      if (!couldBeCommand) return;

      const botJids = collectBotJids(sock);
      const parsed = CommandParser.parse(body, { botJids, mentionedJids, quotedAuthor });

      if (parsed.unknown) {
        const unknownLocale = this.deps.db.getLocale(chatId);
        return await safeReply(msg, chatId, sock, t(unknownLocale, 'unknownCommand', parsed.unknown.typed, parsed.unknown.suggestion));
      }

      const { action, args } = parsed;
      if (!action) return;

      const locale = this.deps.db.getLocale(chatId);
      // The bot's own mention addresses it; it is never a target of a command.
      const mentions = collectMentions(msg, mentionedJids, botJids);

      const spec = commandSpec(action);
      if (spec) {
        const typed = spec.mentionDriven && mentions.length > 0 ? [] : args;
        if (typed.length > spec.maxArgs) {
          const extra = typed.slice(spec.maxArgs).join(' ');
          return await safeReply(msg, chatId, sock, t(locale, 'unexpectedArgs', extra, t(locale, spec.usageKey)));
        }
      }

      switch (action) {
        case 'create':
          await handleCreate(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'join':
          await handleJoin(this.deps, msg, chatId, senderId, userName, sock, locale, false);
          break;
        case 'waitlist':
          await handleJoin(this.deps, msg, chatId, senderId, userName, sock, locale, true);
          break;
        case 'leave':
          await handleLeave(this.deps, msg, chatId, senderId, args, mentions, sock, locale);
          break;
        case 'status':
          await handleStatus(this.deps, msg, chatId, sock, locale);
          break;
        case 'stats':
          await handleStats(this.deps, msg, chatId, senderId, sock, locale);
          break;
        case 'result':
          await handleResult(this.deps, msg, chatId, senderId, args, mentions, sock, locale);
          break;
        case 'medals':
          await handleMedals(this.deps, msg, chatId, senderId, sock, locale);
          break;
        case 'cancel':
          await handleCancel(this.deps, msg, chatId, senderId, sock, locale);
          break;
        case 'conclude':
          await handleConclude(this.deps, msg, chatId, senderId, sock, locale);
          break;
        case 'resize':
          await handleResize(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'rename':
          await handleRename(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'invite':
          await handleInvite(this.deps, msg, chatId, senderId, userName, args, mentions, sock, locale);
          break;
        case 'lang':
          await handleLang(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'groups':
          await handleGroups(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'reschedule':
          await handleReschedule(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'repeat':
          await handleRepeat(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'autorepeat':
          await handleAutoRepeat(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'autogroup':
          await handleAutoGroup(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'reminders':
          await handleReminders(this.deps, msg, chatId, senderId, args, sock, locale);
          break;
        case 'help':
          await safeReply(msg, chatId, sock, t(locale, 'helpMessage'));
          break;
        default:
          break;
      }
    } catch (err) {
      console.error('Error in handleCommand:', err);
    }
  }

  /**
   * Remembers the sender's public WhatsApp name under every id they use, so a
   * later @mention invite can name them the same way !join would.
   */
  private rememberName(msg: WAMessage, senderId: string): void {
    if (!msg.pushName) return;
    rememberMemberName(this.deps.contactNames, this.deps.db, senderId, msg.pushName);
    const altId = msg.key?.participantAlt;
    if (altId) rememberMemberName(this.deps.contactNames, this.deps.db, jidNormalizedUser(altId), msg.pushName);
  }
}
