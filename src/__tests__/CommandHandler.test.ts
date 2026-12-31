import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CommandHandler } from '../CommandHandler.js';
import { EventService } from '../EventService.js';
import { DatabaseManager } from '../Database.js';
import { pinToday } from './clock.js';

// Mocking the Baileys types and utilities
vi.mock('@whiskeysockets/baileys', async importOriginal => ({
  ...(await importOriginal<typeof import('@whiskeysockets/baileys')>()),
  jidNormalizedUser: (jid: string) => jid.split(':')[0] || jid
}));

/**
 * Stands in for sendMessage, copying the body of a message with buttons to
 * `text`, so a reply reads the same whether or not it carries any.
 */
const send = async (_jid: string, content: any, _options?: unknown): Promise<any> => {
  if (content.replyButtons) content.text = content.replyButtons.body;
};

describe('CommandHandler', () => {
  let db: DatabaseManager;
  let service: EventService;
  let handler: CommandHandler;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';
  const userId = 'user@s.whatsapp.net';

  const mockSock: any = {
    user: { id: adminId },
    groupMetadata: vi.fn(),
    sendMessage: vi.fn(send)
  };

  const createMockMsg = (text: string, fromMe = false, participant = userId): any => ({
    key: {
      remoteJid: chatId,
      fromMe,
      participant
    },
    message: {
      conversation: text
    },
    pushName: 'Test User'
  });

  const createMentionMsg = (text: string, mentionedJids: string[], participant = adminId): any => ({
    key: {
      remoteJid: chatId,
      fromMe: false,
      participant
    },
    message: {
      extendedTextMessage: {
        text,
        contextInfo: {
          mentionedJid: mentionedJids
        }
      }
    },
    pushName: 'Admin User'
  });

  // mockSock.user.id is adminId, so adminId is also the JID the bot answers to.
  const createReplyMsg = (text: string, quotedAuthor: string, participant = userId): any => ({
    key: {
      remoteJid: chatId,
      fromMe: false,
      participant
    },
    message: {
      extendedTextMessage: {
        text,
        contextInfo: {
          participant: quotedAuthor
        }
      }
    },
    pushName: 'Test User'
  });

  const repliedTexts = (): string[] => mockSock.sendMessage.mock.calls.map((call: any[]) => call[1]?.text ?? '');

  beforeEach(() => {
    vi.clearAllMocks();
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    handler = new CommandHandler(service, db);
  });

  it('should ignore messages that do not start with !', async () => {
    const msg = createMockMsg('Hello bot');
    await handler.handleCommand(msg, mockSock);
    expect(mockSock.sendMessage).not.toHaveBeenCalled();
  });

  it('should show help message for !help', async () => {
    const msg = createMockMsg('!help');
    await handler.handleCommand(msg, mockSock);
    expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
      text: expect.stringContaining('Count Me In')
    }), expect.anything());
  });

  describe('!stats', () => {
    const ana = 'ana@s.whatsapp.net';
    const luis = 'luis@s.whatsapp.net';

    function finishedEvent(at: string, attendees: Array<[string, string]>) {
      const id = Number(db.createEvent(chatId, 'Padel', 10, true, adminId, at, 'UTC'));
      for (const [jid, name] of attendees) db.addParticipant(id, jid, name, 'joined');
      db.concludeEvent(id);
    }

    it('tells the group when there is nothing to rank yet', async () => {
      await handler.handleCommand(createMockMsg('!stats'), mockSock);

      expect(repliedTexts()[0]).toContain('No finished events');
    });

    it('lists the most regular attendees with their count and streak', async () => {
      finishedEvent('2026-03-01T18:00:00Z', [[ana, 'Ana'], [luis, 'Luis']]);
      finishedEvent('2026-03-08T18:00:00Z', [[ana, 'Ana']]);
      finishedEvent('2026-03-15T18:00:00Z', [[ana, 'Ana']]);

      await handler.handleCommand(createMockMsg('!stats'), mockSock);

      const text = repliedTexts()[0]!;
      expect(text).toContain('3 finished events');
      expect(text).toContain('🥇 Ana — 3/3 · 🔥 3');
      expect(text).toContain('🥈 Luis — 1/3');
    });

    it('shows the asker their own place when they are outside the top list', async () => {
      for (let day = 1; day <= 3; day++) {
        const crowd: Array<[string, string]> = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => [`${n}@s.whatsapp.net`, n.toUpperCase()]);
        finishedEvent(`2026-03-0${day}T18:00:00Z`, crowd);
      }
      finishedEvent('2026-03-09T18:00:00Z', [[userId, 'Test User']]);

      await handler.handleCommand(createMockMsg('!stats'), mockSock);

      const text = repliedTexts()[0]!;
      expect(text).not.toContain('Test User —');
      expect(text).toContain('👤 You: #7 — 1/4');
    });

    it('answers in the language of the chat', async () => {
      db.setLocale(chatId, 'es');

      await handler.handleCommand(createMockMsg('!estadisticas'), mockSock);

      expect(repliedTexts()[0]).toContain('Aún no hay eventos finalizados');
    });

    it('refuses extra arguments like the other commands', async () => {
      await handler.handleCommand(createMockMsg('!stats now'), mockSock);

      expect(repliedTexts()[0]).toContain('!stats');
    });
  });

  describe('!result and !medals', () => {
    const ana = 'ana@s.whatsapp.net';
    const luis = 'luis@s.whatsapp.net';
    const lastReply = () => repliedTexts().at(-1)!;

    function finishedPool(at = '2026-03-01T18:00:00Z'): number {
      const id = Number(db.createEvent(chatId, 'Padel', 8, true, adminId, at, 'UTC'));
      const players: Array<[string, string]> = [[ana, 'Ana'], [luis, 'Luis'], ['marta@s.whatsapp.net', 'Marta'], ['pepe@s.whatsapp.net', 'Pepe']];
      for (const [jid, name] of players) db.addParticipant(id, jid, name, 'joined');
      db.concludeEvent(id);
      return id;
    }

    beforeEach(() => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }, { id: userId, admin: null }, { id: ana, admin: null }, { id: luis, admin: null }],
      });
    });

    it('lets an admin record a result with mentions and typed names', async () => {
      const id = finishedPool();

      await handler.handleCommand(createMentionMsg('!result @ana @luis Marta Pepe', [ana, luis]), mockSock);

      expect(lastReply()).toContain('🥇 Ana & Luis');
      expect(lastReply()).toContain('🥈 Marta & Pepe');
      expect(db.getEventMedals(id)).toHaveLength(4);
    });

    it('keeps the typed order when WhatsApp lists the mentions in another order', async () => {
      finishedPool();

      await handler.handleCommand(createMentionMsg('!result Marta @luis Pepe @ana', [ana, luis]), mockSock);

      expect(lastReply()).toContain('🥇 Marta & Luis');
      expect(lastReply()).toContain('🥈 Pepe & Ana');
    });

    it('refuses a non-admin and records nothing', async () => {
      const id = finishedPool();

      await handler.handleCommand(createMockMsg('!result Ana Luis Marta Pepe', false, userId), mockSock);

      expect(lastReply()).toContain('Only group admins');
      expect(db.getEventMedals(id)).toEqual([]);
    });

    it('shows the last result to anyone', async () => {
      finishedPool();
      await handler.handleCommand(createMockMsg('!result Ana Luis Marta Pepe', false, adminId), mockSock);

      await handler.handleCommand(createMockMsg('!resultado', false, userId), mockSock);

      expect(lastReply()).toContain('🥇 Ana & Luis');
    });

    it('ranks the medal board by golds and adds medal counts to !stats', async () => {
      finishedPool('2026-03-01T18:00:00Z');
      await handler.handleCommand(createMockMsg('!result Ana Luis Marta Pepe', false, adminId), mockSock);
      finishedPool('2026-03-08T18:00:00Z');
      await handler.handleCommand(createMockMsg('!result Ana Marta Luis Pepe', false, adminId), mockSock);

      await handler.handleCommand(createMockMsg('!medals', false, userId), mockSock);
      const board = lastReply();
      expect(board).toContain('2 pools');
      expect(board).toContain('🥇 Ana — 2🥇');
      expect(board).toContain('Pepe — 2🥈');

      await handler.handleCommand(createMockMsg('!stats', false, userId), mockSock);
      expect(lastReply()).toContain('Ana — 2/2 · 🔥 2 · 2🥇');
    });

    it('refuses a hand-typed @name that WhatsApp did not turn into a mention', async () => {
      const id = finishedPool();

      await handler.handleCommand(createMentionMsg('!result @Ana @luis Marta Pepe', [luis]), mockSock);

      expect(lastReply()).toContain('mention');
      expect(db.getEventMedals(id)).toEqual([]);
    });

    it('tells the group when no result was recorded yet', async () => {
      await handler.handleCommand(createMockMsg('!medallero', false, userId), mockSock);

      expect(lastReply()).toContain('No pool results');
    });
  });

  describe('!create', () => {
    it('should allow admin to create an event', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!create "My Party" 10', true, adminId);
      await handler.handleCommand(msg, mockSock);

      const activeEvent = db.getActiveEvent(chatId);
      expect(activeEvent?.title).toBe('My Party');
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Party')
      }), expect.anything());
    });

    it('should support macOS/iOS curly quotes (smart quotes)', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!create “La hostia” 67', true, adminId);
      await handler.handleCommand(msg, mockSock);

      const activeEvent = db.getActiveEvent(chatId);
      expect(activeEvent?.title).toBe('La hostia');
      expect(activeEvent?.slots).toBe(67);
    });

    it('should deny non-admin from creating an event', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: userId, admin: null }]
      });

      const msg = createMockMsg('!create "My Party" 10');
      await handler.handleCommand(msg, mockSock);

      const activeEvent = db.getActiveEvent(chatId);
      expect(activeEvent).toBeUndefined();
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Only group admins')
      }), expect.anything());
    });

    describe('slots validation', () => {
      beforeEach(() => {
        mockSock.groupMetadata.mockResolvedValue({
          participants: [{ id: adminId, admin: 'admin' }]
        });
      });

      it.each([
        ['non-numeric slots', '!create "My Party" abc'],
        ['missing slots', '!create "My Party"'],
        ['whitespace slots', '!create "My Party" " "'],
        ['a removed flag in place of slots', '!create "My Party" --close-and-group'],
      ])('rejects %s without writing to the database', async (_label, body) => {
        const msg = createMockMsg(body, true, adminId);
        await handler.handleCommand(msg, mockSock);

        expect(db.getActiveEvent(chatId)).toBeUndefined();
        expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
          text: expect.stringContaining('Usage')
        }), expect.anything());
      });

      it('rejects trailing garbage rather than silently truncating it', async () => {
        const msg = createMockMsg('!create "My Party" 12abc', true, adminId);
        await handler.handleCommand(msg, mockSock);

        expect(db.getActiveEvent(chatId)).toBeUndefined();
      });

      it('rejects fractional slots', async () => {
        const msg = createMockMsg('!create "My Party" 2.5', true, adminId);
        await handler.handleCommand(msg, mockSock);

        expect(db.getActiveEvent(chatId)).toBeUndefined();
      });

      it('stores a valid slot count', async () => {
        const msg = createMockMsg('!create "My Party" 10', true, adminId);
        await handler.handleCommand(msg, mockSock);

        expect(db.getActiveEvent(chatId)?.slots).toBe(10);
      });
    });
  });

  describe('!join', () => {
    it('should call EventService.joinEvent and reply', async () => {
      service.createEvent(chatId, 'My Party', 2, adminId);
      const msg = createMockMsg('!join');
      await handler.handleCommand(msg, mockSock);

      const participants = db.getParticipants(db.getActiveEvent(chatId)!.id);
      expect(participants.length).toBe(1);
      expect(mockSock.sendMessage).toHaveBeenCalled();
    });

    it('should still join when saving the learned name fails', async () => {
      service.createEvent(chatId, 'My Party', 2, adminId);
      vi.spyOn(db, 'setMemberName').mockImplementation(() => { throw new Error('SQLITE_BUSY'); });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await handler.handleCommand(createMockMsg('!join'), mockSock);

      const participants = db.getParticipants(db.getActiveEvent(chatId)!.id);
      expect(participants[0]!.user_name).toBe('Test User');
      errorSpy.mockRestore();
    });
  });

  describe('!rename', () => {
    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      service.createEvent(chatId, 'Old Name', 5, adminId);
      await handler.handleCommand(createMockMsg('!rename "New Name"'), mockSock);
      expect(db.getActiveEvent(chatId)?.title).toBe('Old Name');
    });

    it('should reply with usage when no title given', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Old Name', 5, adminId);
      await handler.handleCommand(createMockMsg('!rename', true, adminId), mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('!rename')
      }), expect.anything());
    });

    it('should allow admin to rename the event', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Old Name', 5, adminId);
      await handler.handleCommand(createMockMsg('!rename "New Name"', true, adminId), mockSock);
      expect(db.getActiveEvent(chatId)?.title).toBe('New Name');
    });

    it('should support curly quotes', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Old Name', 5, adminId);
      await handler.handleCommand(createMockMsg('!rename \u201cFiesta Grande\u201d', true, adminId), mockSock);
      expect(db.getActiveEvent(chatId)?.title).toBe('Fiesta Grande');
    });
  });

  describe('admin check in groups that address members by LID', () => {
    const adminLid = '111222333@lid';

    it('recognises an admin whose message carries the phone number while the group lists their LID', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminLid, phoneNumber: adminId, lid: adminLid, admin: 'admin' }],
      });
      service.createEvent(chatId, 'Old Name', 5, adminId);

      await handler.handleCommand(createMockMsg('!rename "New Name"', false, adminId), mockSock);

      expect(db.getActiveEvent(chatId)?.title).toBe('New Name');
    });

    it('recognises an admin whose message carries the LID while the group lists their phone number', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, phoneNumber: adminId, lid: adminLid, admin: 'superadmin' }],
      });
      service.createEvent(chatId, 'Old Name', 5, adminId);

      await handler.handleCommand(createMockMsg('!rename "New Name"', false, adminLid), mockSock);

      expect(db.getActiveEvent(chatId)?.title).toBe('New Name');
    });

    it('still refuses a regular member under either id', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminLid, phoneNumber: userId, lid: adminLid, admin: null }],
      });
      service.createEvent(chatId, 'Old Name', 5, adminId);

      await handler.handleCommand(createMockMsg('!rename "New Name"', false, userId), mockSock);

      expect(db.getActiveEvent(chatId)?.title).toBe('Old Name');
    });
  });

  describe('!resize', () => {
    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      await handler.handleCommand(createMockMsg('!resize 3'), mockSock);
      expect(db.getActiveEvent(chatId)?.slots).toBe(5);
    });

    it('should reply with usage when no number given', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      await handler.handleCommand(createMockMsg('!resize', true, adminId), mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('!resize')
      }), expect.anything());
    });

    it('should allow admin to update slots', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      await handler.handleCommand(createMockMsg('!resize 10', true, adminId), mockSock);
      expect(db.getActiveEvent(chatId)?.slots).toBe(10);
    });

    it('should demote excess participants when slots reduced', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 3, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'U1');
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'U2');
      service.joinEvent(chatId, 'u3@s.whatsapp.net', 'U3');
      await handler.handleCommand(createMockMsg('!resize 1', true, adminId), mockSock);
      const event = db.getActiveEvent(chatId)!;
      expect(db.getParticipants(event.id).filter(p => p.status === 'joined').length).toBe(1);
      expect(db.getParticipants(event.id).filter(p => p.status === 'waitlisted').length).toBe(2);
    });

    it('should auto-promote !join waitlisters when slots increase', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'U1'); // fills the slot
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'U2'); // goes to waitlist via !join
      service.joinEvent(chatId, 'u3@s.whatsapp.net', 'U3'); // goes to waitlist via !join

      await handler.handleCommand(createMockMsg('!resize 3', true, adminId), mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      expect(participants.filter(p => p.status === 'joined').length).toBe(3);
      expect(participants.filter(p => p.status === 'waitlisted').length).toBe(0);
      // Should send a bulk promotion message
      const calls = mockSock.sendMessage.mock.calls.map((c: any) => c[1].text as string);
      expect(calls.some(t => t && t.includes('promoted'))).toBe(true);
    });

    it('should NOT auto-promote !waitlist waitlisters when slots increase', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'U1'); // fills the slot
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'U2', true); // explicit !waitlist

      await handler.handleCommand(createMockMsg('!resize 2', true, adminId), mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      expect(participants.filter(p => p.status === 'joined').length).toBe(1);
      expect(participants.filter(p => p.status === 'waitlisted').length).toBe(1);
      // No bulk promotion message
      const calls = mockSock.sendMessage.mock.calls.map((c: any) => c[1].text as string);
      expect(calls.some(t => t && t.includes('promoted'))).toBe(false);
    });

    it('should only promote up to the number of new available slots', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'U1');
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'U2'); // waitlist via !join
      service.joinEvent(chatId, 'u3@s.whatsapp.net', 'U3'); // waitlist via !join

      await handler.handleCommand(createMockMsg('!resize 2', true, adminId), mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      expect(participants.filter(p => p.status === 'joined').length).toBe(2);
      expect(participants.filter(p => p.status === 'waitlisted').length).toBe(1);
    });

    it('should preserve FIFO order when promoting from waitlist', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'U1');
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'U2'); // first in waitlist
      service.joinEvent(chatId, 'u3@s.whatsapp.net', 'U3'); // second in waitlist

      await handler.handleCommand(createMockMsg('!resize 2', true, adminId), mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      const promoted = participants.find(p => p.user_id === 'u2@s.whatsapp.net');
      const stillWaiting = participants.find(p => p.user_id === 'u3@s.whatsapp.net');
      expect(promoted?.status).toBe('joined');
      expect(stillWaiting?.status).toBe('waitlisted');
    });
  });

  describe('!invite', () => {
    it('should allow admin to invite a guest', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      const msg = createMockMsg('!invite "Guest Name"', false, adminId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      const guest = participants.find(p => p.user_name === 'Guest Name')!;

      expect(guest).toBeDefined();
      expect(guest.user_id).toContain('guest:');
      expect(guest.invited_by).toBe(adminId);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Guest Name')
      }), expect.anything());
    });

    it('should allow non-admin to invite a guest', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      const msg = createMockMsg('!invite "Guest Name"');
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      const guest = participants.find(p => p.user_name === 'Guest Name')!;

      expect(guest).toBeDefined();
      expect(guest.user_id).toContain('guest:');
      expect(guest.invited_by).toBe(userId);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Guest Name')
      }), expect.anything());
    });

    it('should format guest names correctly in status', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      await handler.handleCommand(createMockMsg('!invite "Juan"', false, adminId), mockSock);

      mockSock.sendMessage.mockClear();
      await handler.handleCommand(createMockMsg('!status'), mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining("Juan (Test User's guest)")
      }), expect.anything());
    });

    it('should add guest to waitlist if full', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, adminId, 'Admin');

      const msg = createMockMsg('!invite "Guest"', false, adminId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const guest = db.getParticipants(event.id).find(p => p.user_name === 'Guest')!;
      expect(guest.status).toBe('waitlisted');
    });

    it('should use notify name from groupMetadata for mentioned member', async () => {
      const memberJid = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberJid, notify: 'Alex Huercano' }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const msg = createMentionMsg('!invite @member', [memberJid]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant).toBeDefined();
      expect(participant!.user_name).toBe('Alex Huercano');
      expect(participant!.status).toBe('joined');
      expect(participant!.invited_by).toBeNull();
    });

    it('should fall back to contact store name when notify is absent', async () => {
      const memberJid = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberJid }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const contactNames = new Map<string, string>();
      contactNames.set(memberJid, 'From Contacts');
      const handlerWithContacts = new CommandHandler(service, db, contactNames);

      const msg = createMentionMsg('!invite @member', [memberJid]);
      await handlerWithContacts.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant!.user_name).toBe('From Contacts');
    });

    it('should fall back to isolate name when notify and contacts are absent', async () => {
      const memberJid = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberJid }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const msg = createMentionMsg('!invite ⁨María García⁩', [memberJid]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant!.user_name).toBe('María García');
    });

    it('should keep a learned pushName across a bot restart', async () => {
      const memberJid = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberJid }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const chatter = createMockMsg('hola a todos', false, memberJid);
      chatter.pushName = 'Alex Public';
      await handler.handleCommand(chatter, mockSock);

      const restarted = new CommandHandler(service, db, new Map(db.getMemberNames()));
      const msg = createMentionMsg('!invite @member', [memberJid]);
      await restarted.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant!.user_name).toBe('Alex Public');
    });

    it('should use pushName learned from an earlier message of the mentioned member', async () => {
      const memberJid = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberJid }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const chatter = createMockMsg('hola a todos', false, memberJid);
      chatter.pushName = 'Alex Public';
      await handler.handleCommand(chatter, mockSock);

      const msg = createMentionMsg('!invite @member', [memberJid]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant!.user_name).toBe('Alex Public');
    });

    it('should learn pushName under the alternate id when the sender uses a LID', async () => {
      const memberLid = '111222333@lid';
      const memberPn = '34600111222@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberLid, phoneNumber: memberPn }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const chatter = createMockMsg('hola', false, memberLid);
      chatter.key.participantAlt = memberPn;
      chatter.pushName = 'Alex Public';
      await handler.handleCommand(chatter, mockSock);

      const msg = createMentionMsg('!invite @member', [memberPn]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberPn);
      expect(participant!.user_name).toBe('Alex Public');
    });

    it('should resolve contact name through the phone number when the mention uses a LID', async () => {
      const memberLid = '111222333@lid';
      const memberPn = '34600111222@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberLid, phoneNumber: memberPn }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const contactNames = new Map<string, string>();
      contactNames.set(memberPn, 'From Contacts');
      const handlerWithContacts = new CommandHandler(service, db, contactNames);

      const msg = createMentionMsg('!invite @member', [memberLid]);
      await handlerWithContacts.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberLid);
      expect(participant!.user_name).toBe('From Contacts');
    });

    it('should resolve contact name through the LID mapping store when metadata has no phone number', async () => {
      const memberLid = '111222333@lid';
      const memberPn = '34600111222@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberLid }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const contactNames = new Map<string, string>();
      contactNames.set(memberPn, 'Mapped Name');
      const handlerWithContacts = new CommandHandler(service, db, contactNames);

      const sockWithLid: any = {
        ...mockSock,
        signalRepository: {
          lidMapping: {
            getPNForLID: vi.fn().mockResolvedValue(memberPn),
            getLIDForPN: vi.fn().mockResolvedValue(null)
          }
        }
      };

      const msg = createMentionMsg('!invite @member', [memberLid]);
      await handlerWithContacts.handleCommand(msg, sockWithLid);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberLid);
      expect(participant!.user_name).toBe('Mapped Name');
    });

    it('should fall back to the phone number, never the LID digits, when no name is known', async () => {
      const memberLid = '111222333@lid';
      const memberPn = '34600111222@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: memberLid, phoneNumber: memberPn }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const msg = createMentionMsg('!invite @member', [memberLid]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberLid);
      expect(participant!.user_name).toBe('+34 600 11 12 22');
    });

    it('should join multiple mentioned members using their names', async () => {
      const jid1 = 'member1@s.whatsapp.net';
      const jid2 = 'member2@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: adminId, admin: 'admin' },
          { id: jid1, notify: 'Alice' },
          { id: jid2, notify: 'Bob' }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const msg = createMentionMsg('!invite @member1 @member2', [jid1, jid2]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      expect(participants.find(p => p.user_id === jid1)?.user_name).toBe('Alice');
      expect(participants.find(p => p.user_id === jid2)?.user_name).toBe('Bob');
    });

    it('lists a mentioned member with no known name as a mention, then by name once learned', async () => {
      const memberJid = '34600111222@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }, { id: memberJid }] });
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMentionMsg('!invite @member', [memberJid]), mockSock);

      const status = mockSock.sendMessage.mock.calls.map((c: any[]) => c[1]).find((c: any) => c.text?.includes('1. '));
      expect(status.text).toContain('1. @34600111222');
      expect(status.mentions).toEqual([memberJid]);

      // Once the member writes, their public name is known and no ping is needed.
      await handler.handleCommand(createMockMsg('hello', false, memberJid), mockSock);
      mockSock.sendMessage.mockClear();
      await handler.handleCommand(createMockMsg('!status'), mockSock);

      const later = mockSock.sendMessage.mock.calls[0][1];
      expect(later.text).toContain('1. Test User');
      expect(later.mentions).toEqual([]);
    });

    it('should allow non-admin to use @mention invite', async () => {
      const memberJid = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [
          { id: userId, admin: null },
          { id: memberJid, notify: 'Mentioned Member' }
        ]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      const msg = createMentionMsg('!invite @member', [memberJid], userId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant).toBeDefined();
      expect(participant!.user_name).toBe('Mentioned Member');
      expect(participant!.status).toBe('joined');
    });

    it('should put mentioned member on waitlist when event is full', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, 'other@s.whatsapp.net', 'Other');
      const memberJid = 'member@s.whatsapp.net';

      const msg = createMentionMsg('!invite @member', [memberJid]);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participant = db.getParticipants(event.id).find(p => p.user_id === memberJid);
      expect(participant?.status).toBe('waitlisted');
    });

    it('should fall through to guest path when no mentions present', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);

      const msg = createMentionMsg('!invite "External"', [], adminId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const guest = db.getParticipants(event.id).find(p => p.user_name === 'External');
      expect(guest).toBeDefined();
      expect(guest!.user_id).toContain('guest:');
    });
  });

  describe('!leave with index', () => {
    it('should allow a user to remove themselves by index', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Test User');
      
      const msg = createMockMsg('!leave 1');
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      expect(db.getParticipants(event.id).length).toBe(0);
    });

    it('should allow a user to remove their own guest', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Test User');
      service.inviteGuest(chatId, userId, 'Test User', 'Guest');
      
      // Status will be: 1. Test User, 2. Guest
      const msg = createMockMsg('!leave 2');
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      const participants = db.getParticipants(event.id);
      expect(participants.length).toBe(1);
      expect(participants[0]?.user_name).toBe('Test User');
    });

    it('should allow admin to remove anyone', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'User');
      
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      const msg = createMockMsg('!leave 1', true, adminId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      expect(db.getParticipants(event.id).length).toBe(0);
    });

    it('should deny non-admin from removing someone else', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, adminId, 'Admin');
      
      const msg = createMockMsg('!leave 1'); // User trying to remove Admin at index 1
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId)!;
      expect(db.getParticipants(event.id).length).toBe(1);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('only remove yourself or your own guests')
      }), expect.anything());
    });

    it('should handle invalid index', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      const msg = createMockMsg('!leave 99');
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Invalid number')
      }), expect.anything());
    });

    it('should report a bad number rather than hunt for a participant named after it', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Test User');

      await handler.handleCommand(createMockMsg('!leave 0'), mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Invalid number')
      }), expect.anything());
      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(1);
    });
  });

  describe('buttons', () => {
    const nextId = 'next@s.whatsapp.net';
    const createTap = (id: string, participant = userId): any => ({
      key: { remoteJid: chatId, fromMe: false, participant },
      message: { templateButtonReplyMessage: { selectedId: id, selectedDisplayText: 'tap' } },
      pushName: 'Tapper',
    });
    const activeId = () => db.getActiveEvent(chatId)!.id;
    const statusOf = (id: string) => db.getParticipant(activeId(), id)?.status;
    const sentButtons = (): string[][] => mockSock.sendMessage.mock.calls
      .map((c: any[]) => (c[1]?.replyButtons?.buttons ?? []).map((b: any) => b.id));

    /** userId holds the only spot, nextId is offered it after userId leaves. */
    const offerSpotToNext = () => {
      service.createEvent(chatId, 'Padel', 1, adminId);
      service.joinEvent(chatId, userId, 'Test User');
      service.joinEvent(chatId, nextId, 'Next Up');
      service.leaveEvent(chatId, userId);
    };

    beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('signs the tapper up under their own name, in any group', async () => {
      service.createEvent(chatId, 'Padel', 2, adminId);

      await handler.handleCommand(createTap(`cmi:join:${activeId()}`), mockSock);

      expect(db.getParticipant(activeId(), userId)).toMatchObject({ status: 'joined', user_name: 'Tapper' });
      expect(repliedTexts().join()).toContain('1. Tapper');
    });

    it('puts the tapper on the waitlist when the event is full', async () => {
      service.createEvent(chatId, 'Padel', 1, adminId);
      service.joinEvent(chatId, nextId, 'Next Up');

      await handler.handleCommand(createTap(`cmi:join:${activeId()}`), mockSock);

      expect(statusOf(userId)).toBe('waitlisted');
    });

    it('does nothing but explain when the button belongs to an earlier event', async () => {
      service.createEvent(chatId, 'Old', 2, adminId);
      const oldId = activeId();
      service.cancelEvent(chatId);
      await handler.handleCommand(createTap(`cmi:join:${oldId}`), mockSock);
      service.createEvent(chatId, 'New', 2, adminId);
      await handler.handleCommand(createTap(`cmi:join:${oldId}`), mockSock);

      expect(db.getParticipants(activeId())).toEqual([]);
      expect(repliedTexts()).toEqual([expect.stringContaining('earlier event'), expect.stringContaining('earlier event')]);
    });

    it('lets only the offered person confirm or decline', async () => {
      offerSpotToNext();
      // A confirmed player tapping someone else's Decline must keep their spot.
      service.resizeEvent(chatId, 2);
      service.joinEvent(chatId, userId, 'Test User');
      expect(statusOf(userId)).toBe('joined');

      for (const action of ['confirm', 'decline']) {
        await handler.handleCommand(createTap(`cmi:${action}:${activeId()}`), mockSock);
        await handler.handleCommand(createTap(`cmi:${action}:${activeId()}`, 'stranger@s.whatsapp.net'), mockSock);
      }

      expect(statusOf(userId)).toBe('joined');
      expect(statusOf(nextId)).toBe('pending_promotion');
      expect(statusOf('stranger@s.whatsapp.net')).toBeUndefined();
      expect(repliedTexts()).toHaveLength(4);
      expect(repliedTexts().every(text => text.includes('someone else'))).toBe(true);
    });

    it('confirms the offered spot', async () => {
      offerSpotToNext();
      await handler.handleCommand(createTap(`cmi:confirm:${activeId()}`, nextId), mockSock);
      expect(statusOf(nextId)).toBe('joined');
    });

    it('releases the offered spot on decline', async () => {
      offerSpotToNext();
      await handler.handleCommand(createTap(`cmi:decline:${activeId()}`, nextId), mockSock);
      expect(statusOf(nextId)).toBeUndefined();
    });

    it('ignores ids that are not its own', async () => {
      service.createEvent(chatId, 'Padel', 2, adminId);
      for (const id of ['!cancel', `cmi:cancel:${activeId()}`, 'yes']) {
        await handler.handleCommand(createTap(id, adminId), mockSock);
      }
      expect(mockSock.sendMessage).not.toHaveBeenCalled();
      expect(db.getActiveEvent(chatId)).toBeDefined();
    });

    it('adds buttons to the announcement, the board and the offer in the chat', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });

      await handler.handleCommand(createMockMsg('!create "Padel" 1', false, adminId), mockSock);
      const join = [`cmi:join:${activeId()}`, `cmi:menu:${activeId()}`];
      expect(sentButtons()).toEqual([join]);

      service.joinEvent(chatId, userId, 'Test User');
      service.joinEvent(chatId, nextId, 'Next Up');
      mockSock.sendMessage.mockClear();
      await handler.handleCommand(createMockMsg('!leave'), mockSock);
      expect(sentButtons()).toEqual([[`cmi:confirm:${activeId()}`, `cmi:decline:${activeId()}`], join]);
    });

    it('leaves refused commands without buttons', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Padel', 1, adminId);

      await handler.handleCommand(createMockMsg('!create "Other" 1', false, adminId), mockSock);

      expect(sentButtons()).toEqual([[]]);
    });

    describe('private menu', () => {
      const lid = '111@lid';
      const createPrivateTap = (action: string, eventId = activeId(), from = userId, alt?: string): any => ({
        key: { remoteJid: from, fromMe: false, remoteJidAlt: alt },
        message: { templateButtonReplyMessage: { selectedId: `cmi:${action}:${eventId}`, selectedDisplayText: 'tap' } },
        pushName: 'Tapper',
      });
      const sentTo = (jid: string) => mockSock.sendMessage.mock.calls.filter((c: any[]) => c[0] === jid).map((c: any[]) => c[1]);
      const lastMenu = (jid = userId) => {
        const sent = sentTo(jid).at(-1);
        return {
          text: sent.replyButtons.body,
          actions: sent.replyButtons.buttons.map((b: any) => b.id.split(':')[1]),
        };
      };

      beforeEach(() => {
        mockSock.sendMessage.mockReset();
        mockSock.groupMetadata.mockResolvedValue({ subject: 'Monday padel', participants: [{ id: userId }, { id: nextId }] });
        service.createEvent(chatId, 'Padel', 1, adminId);
      });

      it('answers a tap in the group with a private message only', async () => {
        await handler.handleCommand(createTap(`cmi:menu:${activeId()}`), mockSock);

        expect(sentTo(chatId)).toEqual([]);
        expect(lastMenu().actions).toEqual(['join', 'status', 'help']);
        expect(lastMenu().text.split('\n').slice(0, 3)).toEqual(['👥 Group: Monday padel', '*Padel*', '❌ You are not signed up.']);
      });

      it('still sends the menu when the group name cannot be read', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        mockSock.groupMetadata.mockRejectedValueOnce(new Error('timeout'));

        await handler.handleCommand(createTap(`cmi:menu:${activeId()}`), mockSock);

        expect(lastMenu().text).not.toContain('Group:');
      });

      it('says so in the group when the private message cannot be sent', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        mockSock.sendMessage.mockImplementation(async (jid: string) => { if (jid === userId) throw new Error('no session'); });

        await handler.handleCommand(createTap(`cmi:menu:${activeId()}`), mockSock);

        expect(sentTo(chatId)).toHaveLength(1);
      });

      it('leaves from private, updates the group and sends a fresh menu', async () => {
        service.joinEvent(chatId, userId, 'Test User');
        service.joinEvent(chatId, nextId, 'Next Up');

        await handler.handleCommand(createPrivateTap('leave'), mockSock);

        expect(statusOf(userId)).toBeUndefined();
        expect(statusOf(nextId)).toBe('pending_promotion');
        expect(sentTo(chatId)).toHaveLength(2);
        expect(mockSock.sendMessage.mock.calls.filter((c: any[]) => c[0] === chatId).map((c: any[]) => c[2])).toEqual([undefined, undefined]);
        expect(lastMenu().actions).toEqual(['join', 'status', 'help']);
      });

      it('finds the sign-up when the private chat uses another id than the group', async () => {
        mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: lid, phoneNumber: userId }] });
        service.joinEvent(chatId, lid, 'Test User');

        await handler.handleCommand(createPrivateTap('leave'), mockSock);

        expect(statusOf(lid)).toBeUndefined();
      });

      it('signs up from private under the id the group uses', async () => {
        mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: lid, phoneNumber: userId }] });

        await handler.handleCommand(createPrivateTap('join'), mockSock);

        expect(statusOf(lid)).toBe('joined');
        expect(lastMenu().actions).toEqual(['leave', 'status', 'help']);
      });

      it('ignores people who are not in the group', async () => {
        await handler.handleCommand(createPrivateTap('join', activeId(), 'stranger@s.whatsapp.net'), mockSock);

        expect(db.getParticipants(activeId())).toEqual([]);
        expect(mockSock.sendMessage).not.toHaveBeenCalled();
      });

      it('answers an out-of-date button with a fresh menu and nothing in the group', async () => {
        await handler.handleCommand(createPrivateTap('leave'), mockSock);

        expect(sentTo(chatId)).toEqual([]);
        expect(lastMenu().actions).toEqual(['join', 'status', 'help']);
      });

      it('refuses a button from an earlier event', async () => {
        const oldId = activeId();
        service.cancelEvent(chatId);

        await handler.handleCommand(createPrivateTap('join', oldId), mockSock);

        expect(sentTo(chatId)).toEqual([]);
        expect(sentTo(userId)).toEqual([expect.objectContaining({ text: expect.stringContaining('earlier event') })]);
        expect(sentTo(userId)[0].text).toContain('Group: Monday padel');
        expect(sentTo(userId)[0].text).toContain('!status in the group');
      });

      it('offers no way out after the teams are drawn with nobody waiting', async () => {
        service.joinEvent(chatId, userId, 'Test User');
        db.setGroupsTriggered(activeId());

        await handler.handleCommand(createTap(`cmi:menu:${activeId()}`), mockSock);

        const sent = sentTo(userId).at(-1);
        expect(lastMenu().actions).toEqual(['status', 'help']);
        expect(sent.replyButtons.body).toContain("can't leave");
      });

      it('answers the status button in private, naming the group', async () => {
        service.joinEvent(chatId, userId, 'Test User');

        await handler.handleCommand(createPrivateTap('status'), mockSock);

        expect(sentTo(chatId)).toEqual([]);
        expect(sentTo(userId)).toHaveLength(1);
        expect(sentTo(userId)[0].text).toContain('Group: Monday padel');
        expect(sentTo(userId)[0].text).toContain('1. Test User');
      });

      it('answers the commands button in private, also after the event is gone', async () => {
        const oldId = activeId();
        service.cancelEvent(chatId);

        await handler.handleCommand(createPrivateTap('help', oldId), mockSock);

        expect(sentTo(chatId)).toEqual([]);
        expect(sentTo(userId)[0].text).toContain('!create');
      });

      it('does not let a button in the group withdraw anyone', async () => {
        service.joinEvent(chatId, userId, 'Test User');

        await handler.handleCommand(createTap(`cmi:leave:${activeId()}`), mockSock);

        expect(statusOf(userId)).toBe('joined');
      });

      it('ignores typed commands in private', async () => {
        await handler.handleCommand({ key: { remoteJid: userId }, message: { conversation: '!join' } } as any, mockSock);

        expect(mockSock.sendMessage).not.toHaveBeenCalled();
      });
    });
  });

  describe('!leave follow-up messages', () => {
    it('should still show the status when the freed-slot message fails to send', async () => {
      service.createEvent(chatId, 'Party', 1, adminId);
      service.joinEvent(chatId, userId, 'Test User');
      service.joinEvent(chatId, 'next@s.whatsapp.net', 'Next Up'); // waitlisted

      // The withdrawal is already committed by the time this message goes out,
      // so a send failure must not take the rest of the reply down with it.
      mockSock.sendMessage.mockImplementation((_chatId: string, content: any, options?: any) => {
        if ((content.replyButtons?.body ?? content.text)?.includes('A slot opened up')) throw new Error('network down');
        if (!options) throw new Error('network down'); // the un-quoted retry path
        return send(_chatId, content);
      });

      await handler.handleCommand(createMockMsg('!leave'), mockSock);

      // Restore before asserting: beforeEach clears calls but not implementations,
      // so a failure here would otherwise leak this one into the next test.
      const sent = repliedTexts().join('\n');
      mockSock.sendMessage.mockReset();

      expect(sent).toContain('1. Next Up (Pending)');
    });
  });

  describe('!leave with a name', () => {
    it('should withdraw the named guest, not the person who typed the command', async () => {
      // The incident this guard exists for: "!invitar Juanlu" then "!salir Juanlu"
      // used to withdraw the sender, because "Juanlu" was silently dropped.
      service.createEvent(chatId, 'Partido', 5, adminId);
      service.joinEvent(chatId, userId, 'Test User');
      await handler.handleCommand(createMockMsg('!invitar Juanlu'), mockSock);

      await handler.handleCommand(createMockMsg('!salir Juanlu'), mockSock);

      const names = db.getParticipants(db.getActiveEvent(chatId)!.id).map(p => p.user_name);
      expect(names).toEqual(['Test User']);
    });

    it('should withdraw a participant an admin names', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Juanlu');

      await handler.handleCommand(createMockMsg('!leave Juanlu', true, adminId), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(0);
    });

    it('should report a name nobody is signed up under', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Test User');

      await handler.handleCommand(createMockMsg('!leave Juanlu'), mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Nobody called "Juanlu" is signed up')
      }), expect.anything());
      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(1);
    });

    it('should refuse an ambiguous name and point at the numbers', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Juanlu');
      service.joinEvent(chatId, 'other@s.whatsapp.net', 'Juan Carlos');

      await handler.handleCommand(createMockMsg('!leave Juan', true, adminId), mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('1. Juanlu, 2. Juan Carlos')
      }), expect.anything());
      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(2);
    });

    it('should withdraw a mentioned member', async () => {
      const memberId = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }, { id: memberId, notify: 'Juanlu' }]
      });
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, memberId, 'Juanlu');

      await handler.handleCommand(createMentionMsg('!leave @member', [memberId]), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(0);
    });
  });

  describe('unexpected arguments', () => {
    it('should warn instead of joining the sender when !join is given a name', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMockMsg('!join Juanlu'), mockSock);

      expect(repliedTexts().join('\n')).toContain('did not understand "Juanlu"');
      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(0);
    });

    it('should point at !invite when !join is misused that way', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMockMsg('!join Juanlu'), mockSock);

      expect(repliedTexts().join('\n')).toContain('!invite "Name"');
    });

    it('should warn instead of silently truncating an unquoted guest name', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMockMsg('!invitar Juan Carlos'), mockSock);

      expect(repliedTexts().join('\n')).toContain('did not understand "Carlos"');
      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(0);
    });

    it('should warn instead of renaming to the first word only', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMockMsg('!rename New Title', true, adminId), mockSock);

      expect(repliedTexts().join('\n')).toContain('Usage: !rename');
      expect(db.getActiveEvent(chatId)!.title).toBe('Party');
    });

    it('should warn on a stray word after a valid index', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);
      service.joinEvent(chatId, userId, 'Test User');

      await handler.handleCommand(createMockMsg('!leave 1 please'), mockSock);

      expect(repliedTexts().join('\n')).toContain('did not understand "please"');
      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(1);
    });

    it('should warn rather than truncate at a straight apostrophe', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMockMsg("!rename 'Tony's Padel'", true, adminId), mockSock);

      expect(repliedTexts().join('\n')).toContain('Usage: !rename');
      expect(db.getActiveEvent(chatId)!.title).toBe('Party');
    });

    it('should still accept a fully scheduled !create', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });

      const msg = createMockMsg('!create "Padel" 8 2099-01-01 20:00 Europe/Madrid', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getActiveEvent(chatId)!.title).toBe('Padel');
    });

    it('should not count mentions as excess arguments for !invite', async () => {
      const first = 'first@s.whatsapp.net';
      const second = 'second@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: first, notify: 'One' }, { id: second, notify: 'Two' }]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMentionMsg('!invite @one @two', [first, second]), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).map(p => p.user_name)).toEqual(['One', 'Two']);
    });
  });

  describe('unknown commands', () => {
    it('should suggest the closest command for a typo', async () => {
      await handler.handleCommand(createMockMsg('!salirr'), mockSock);

      expect(repliedTexts().join('\n')).toContain('Did you mean !salir?');
    });

    it('should suggest for a typo when the bot is mentioned instead of using !', async () => {
      await handler.handleCommand(createMentionMsg('@bot estadio', [adminId], userId), mockSock);

      expect(repliedTexts().join('\n')).toContain('Did you mean !estado?');
    });

    it('should suggest for a typo in a reply to the bot', async () => {
      await handler.handleCommand(createReplyMsg('estadio', adminId), mockSock);

      expect(repliedTexts().join('\n')).toContain('Did you mean !estado?');
    });

    it('should stay silent for text that merely starts with !', async () => {
      await handler.handleCommand(createMockMsg('!!! what a game'), mockSock);

      expect(mockSock.sendMessage).not.toHaveBeenCalled();
    });

    it('should stay silent for a word nowhere near a command', async () => {
      await handler.handleCommand(createMockMsg('!bicicleta'), mockSock);

      expect(mockSock.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe('trigger forms', () => {
    it('should accept a space between the ! and the command', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMockMsg('! join'), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(1);
    });

    it('should accept a command with no ! when the bot is mentioned', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMentionMsg('@bot join', [adminId], userId), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(1);
    });

    it('should accept a command with no ! when replying to the bot', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createReplyMsg('join', adminId), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(1);
    });

    it('should ignore a bare command in a reply to someone other than the bot', async () => {
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createReplyMsg('join', 'someone@s.whatsapp.net'), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).length).toBe(0);
    });

    it('should never sign the bot up when it is mentioned alongside a member', async () => {
      const memberId = 'member@s.whatsapp.net';
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: memberId, notify: 'Juanlu' }]
      });
      service.createEvent(chatId, 'Party', 5, adminId);

      await handler.handleCommand(createMentionMsg('@bot invite @member', [adminId, memberId], userId), mockSock);

      expect(db.getParticipants(db.getActiveEvent(chatId)!.id).map(p => p.user_name)).toEqual(['Juanlu']);
    });
  });

  describe('!groups', () => {
    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      await handler.handleCommand(createMockMsg('!groups'), mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Only group admins')
      }), expect.anything());
    });

    it('should show error when no active event', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      const msg = createMockMsg('!groups', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('No active event')
      }), expect.anything());
    });

    it('should show error when fewer than 2 joined participants', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      service.joinEvent(chatId, userId, 'User');
      const msg = createMockMsg('!groups', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('at least 2')
      }), expect.anything());
    });

    it('should show error for invalid group size', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      const msg = createMockMsg('!groups abc', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('must be a number')
      }), expect.anything());
    });

    it('should show error for group size less than 2', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      const msg = createMockMsg('!groups 1', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('must be a number')
      }), expect.anything());
    });

    it('should default to groups of 4', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      for (let i = 1; i <= 8; i++) {
        service.joinEvent(chatId, `u${i}@s.whatsapp.net`, `User ${i}`);
      }
      const msg = createMockMsg('!groups', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringMatching(/Random Groups \(of 4\)/)
      }), expect.anything());
    });

    it('should accept custom group size', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      for (let i = 1; i <= 6; i++) {
        service.joinEvent(chatId, `u${i}@s.whatsapp.net`, `User ${i}`);
      }
      const msg = createMockMsg('!groups 3', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringMatching(/Random Groups \(of 3\)/)
      }), expect.anything());
    });

    it('should display group labels and participant names', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'Alice');
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'Bob');
      service.joinEvent(chatId, 'u3@s.whatsapp.net', 'Carol');
      const msg = createMockMsg('!groups 2', true, adminId);
      await handler.handleCommand(msg, mockSock);
      const sentText = mockSock.sendMessage.mock.calls[0][1].text;
      expect(sentText).toContain('Group 1:');
      expect(sentText).toContain('Group 2:');
    });

    it('should work with Spanish alias !sorteo', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Fiesta', 10, adminId);
      service.joinEvent(chatId, 'u1@s.whatsapp.net', 'Alice');
      service.joinEvent(chatId, 'u2@s.whatsapp.net', 'Bob');
      const msg = createMockMsg('!sorteo', true, adminId);
      await handler.handleCommand(msg, mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Group')
      }), expect.anything());
    });
  });

  describe('!create with scheduling', () => {
    pinToday();

    it('should create a scheduled event', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!create "Match Day" 10 2026-04-15 18:00 Europe/Madrid', true, adminId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId);
      expect(event?.title).toBe('Match Day');
      expect(event?.event_at).toBeDefined();
      expect(event?.timezone).toBe('Europe/Madrid');
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('📅')
      }), expect.anything());
    });

    it('refuses the removed --close-and-group flag with the usage text', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!create "Match" 10 2099-04-15 18:00 UTC --close-and-group 1h', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getActiveEvent(chatId)).toBeUndefined();
      const reply = mockSock.sendMessage.mock.calls.at(-1)?.[1]?.text as string;
      expect(reply).toContain('I did not understand "--close-and-group 1h"');
      expect(reply).toContain('Usage: !create "Event Title" <slots> [YYYY-MM-DD HH:MM Timezone]');
    });

    it('should refuse an event scheduled in the past', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!create "Match" 10 2020-01-01 18:00 UTC', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getActiveEvent(chatId)).toBeUndefined();
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('already passed')
      }), expect.anything());
    });

    it('should show usage when timezone is missing', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      // Date provided but no timezone
      const msg = createMockMsg('!create "Match" 10 2026-04-15 18:00', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getActiveEvent(chatId)).toBeUndefined();
    });
  });

  describe('!reschedule', () => {
    pinToday();

    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      service.createEvent(chatId, 'Event', 10, adminId, '2026-04-15T18:00:00.000Z', 'UTC');

      await handler.handleCommand(createMockMsg('!reschedule 2026-04-20 20:00 UTC'), mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Only group admins')
      }), expect.anything());
    });

    it('should update event schedule', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      service.createEvent(chatId, 'Event', 10, adminId, '2026-04-15T18:00:00.000Z', 'UTC');

      const msg = createMockMsg('!reschedule 2026-04-20 20:00 UTC', true, adminId);
      await handler.handleCommand(msg, mockSock);

      const event = db.getActiveEvent(chatId);
      expect(event?.event_at).not.toBe('2026-04-15T18:00:00.000Z');
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('rescheduled')
      }), expect.anything());
    });

    it('should show usage on invalid args', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      service.createEvent(chatId, 'Event', 10, adminId);

      const msg = createMockMsg('!reschedule bad-date', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Usage')
      }), expect.anything());
    });

    it('should support Spanish alias !reprogramar', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      service.createEvent(chatId, 'Event', 10, adminId, '2026-04-15T18:00:00.000Z', 'UTC');

      const msg = createMockMsg('!reprogramar 2026-05-01 10:00 UTC', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('rescheduled')
      }), expect.anything());
    });
  });

  describe('!repeat', () => {
    pinToday();

    const adminSock = () => mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
    const concludedEvent = () => {
      const id = db.createEvent(chatId, 'Padel', 8, true, adminId, '2026-01-12T18:00:00.000Z', 'UTC');
      db.concludeEvent(id);
    };

    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      concludedEvent();

      await handler.handleCommand(createMockMsg('!repeat'), mockSock);

      expect(db.getActiveEvent(chatId)).toBeUndefined();
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Only group admins')
      }), expect.anything());
    });

    it('repeats the last event a week later by default', async () => {
      adminSock();
      concludedEvent();

      await handler.handleCommand(createMockMsg('!repeat', true, adminId), mockSock);

      expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-01-19T18:00:00.000Z');
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Padel')
      }), expect.anything());
    });

    it('accepts a period and the Spanish alias', async () => {
      adminSock();
      concludedEvent();

      await handler.handleCommand(createMockMsg('!repetir 2w', true, adminId), mockSock);

      expect(db.getActiveEvent(chatId)?.event_at).toBe('2026-01-26T18:00:00.000Z');
    });

    it('shows usage on a bad period', async () => {
      adminSock();
      concludedEvent();

      await handler.handleCommand(createMockMsg('!repeat banana', true, adminId), mockSock);

      expect(db.getActiveEvent(chatId)).toBeUndefined();
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Usage: !repeat')
      }), expect.anything());
    });

    it('says so when there is nothing to repeat', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!repeat', true, adminId), mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('No previous scheduled event')
      }), expect.anything());
    });
  });

  describe('admin check', () => {
    it('refuses and logs a warning when the group metadata cannot be read', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mockSock.groupMetadata.mockRejectedValue(new Error('rate-overlimit'));

      await handler.handleCommand(createMockMsg('!cancel', true, adminId), mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Only group admins')
      }), expect.anything());
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(chatId), expect.any(Error));
      warn.mockRestore();
    });
  });

  describe('admin-only commands', () => {
    const member = 'member@s.whatsapp.net';
    const lastReply = () => mockSock.sendMessage.mock.calls.at(-1)?.[1]?.text as string;
    const snapshot = () => {
      const event = db.getActiveEvent(chatId);
      return {
        event: event && { id: event.id, title: event.title, slots: event.slots, status: event.status, event_at: event.event_at },
        locale: db.getLocale(chatId),
        reminders: db.getRemindersEnabled(chatId),
        autoRepeat: db.getAutoRepeatDays(chatId),
        autoGroup: db.getAutoGroupOffsetMin(chatId),
        groupSize: db.getGroupSize(chatId),
      };
    };

    beforeEach(() => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: member, admin: null }, { id: adminId, admin: 'admin' }] });
      service.createEvent(chatId, 'Party', 10, adminId);
      service.joinEvent(chatId, 'a@s.whatsapp.net', 'A');
      service.joinEvent(chatId, 'b@s.whatsapp.net', 'B');
    });

    it.each([
      '!create "Other" 5',
      '!cancel',
      '!conclude',
      '!resize 5',
      '!rename "Renamed"',
      '!reschedule 2099-01-01 20:00 UTC',
      '!repeat',
      '!groups',
      '!lang es',
      '!reminders off',
      '!autorepeat 1w',
      '!autogroup 1h 3',
    ])('%s is refused for a non-admin and changes nothing', async text => {
      const before = snapshot();

      await handler.handleCommand(createMockMsg(text, false, member), mockSock);

      expect(lastReply()).toContain('Only group admins');
      expect(snapshot()).toEqual(before);
    });

    it('lets a non-admin join, invite a guest, see the status and withdraw', async () => {
      await handler.handleCommand(createMockMsg('!join', false, member), mockSock);
      await handler.handleCommand(createMockMsg('!invite Guest', false, member), mockSock);
      await handler.handleCommand(createMockMsg('!status', false, member), mockSock);
      expect(lastReply()).toContain('Guest');

      await handler.handleCommand(createMockMsg('!leave', false, member), mockSock);

      const ids = db.getParticipants(db.getActiveEvent(chatId)!.id)
        .filter(p => p.status === 'joined').map(p => p.user_id);
      expect(ids).not.toContain(member);
      expect(mockSock.sendMessage.mock.calls.some(c => String(c[1]?.text).includes('Only group admins'))).toBe(false);
    });
  });

  describe('group size setting', () => {
    const adminSock = () => mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
    const lastReply = () => mockSock.sendMessage.mock.calls.at(-1)?.[1]?.text as string;
    const joinSix = () => {
      service.createEvent(chatId, 'Party', 10, adminId);
      for (let i = 1; i <= 6; i++) service.joinEvent(chatId, `u${i}@s.whatsapp.net`, `User ${i}`);
    };

    it("!groups uses the chat's size", async () => {
      adminSock();
      db.setGroupSize(chatId, 3);
      joinSix();

      await handler.handleCommand(createMockMsg('!groups', true, adminId), mockSock);

      expect(lastReply()).toMatch(/Random Groups \(of 3\)/);
    });

    it('!groups with a size overrides it for one draw without storing it', async () => {
      adminSock();
      db.setGroupSize(chatId, 3);
      joinSix();

      await handler.handleCommand(createMockMsg('!groups 2', true, adminId), mockSock);

      expect(lastReply()).toMatch(/Random Groups \(of 2\)/);
      expect(db.getGroupSize(chatId)).toBe(3);
    });

    it('!autogroup stores an optional size', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autogroup 8h 3', true, adminId), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBe(480);
      expect(db.getGroupSize(chatId)).toBe(3);
      expect(lastReply()).toContain('teams of 3');
    });

    it('!autogroup without a size keeps the stored one', async () => {
      adminSock();
      db.setGroupSize(chatId, 3);

      await handler.handleCommand(createMockMsg('!autogroup 1h', true, adminId), mockSock);

      expect(db.getGroupSize(chatId)).toBe(3);
      expect(lastReply()).toContain('teams of 3');
    });

    it.each(['!autogroup 8h 1', '!autogroup 8h abc', '!autogroup off 3'])('%s shows the usage and changes nothing', async text => {
      adminSock();
      db.setAutoGroupOffsetMin(chatId, 60);

      await handler.handleCommand(createMockMsg(text, true, adminId), mockSock);

      expect(lastReply()).toContain('Usage: !autogroup');
      expect(db.getAutoGroupOffsetMin(chatId)).toBe(60);
      expect(db.getGroupSize(chatId)).toBe(4);
    });

    it('!autogroup off keeps the size', async () => {
      adminSock();
      db.setAutoGroupOffsetMin(chatId, 60);
      db.setGroupSize(chatId, 3);

      await handler.handleCommand(createMockMsg('!autogroup off', true, adminId), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBeNull();
      expect(db.getGroupSize(chatId)).toBe(3);
    });

    it('the status shows the size', async () => {
      db.setAutoGroupOffsetMin(chatId, 480);
      db.setGroupSize(chatId, 3);

      await handler.handleCommand(createMockMsg('!autogroup', true, 'member@s.whatsapp.net'), mockSock);

      expect(lastReply()).toContain('8h');
      expect(lastReply()).toContain('teams of 3');
    });

    it("re-posts the teams in the chat's size after a promotion once they are drawn", async () => {
      service.createEvent(chatId, 'Party', 6, adminId);
      for (let i = 1; i <= 6; i++) service.joinEvent(chatId, `u${i}@s.whatsapp.net`, `User ${i}`);
      service.joinEvent(chatId, 'w@s.whatsapp.net', 'Waiting');
      db.setGroupSize(chatId, 3);
      db.setGroupsTriggered(db.getActiveEvent(chatId)!.id);
      service.leaveEvent(chatId, 'u1@s.whatsapp.net');

      await handler.handleCommand(createMockMsg('!join', false, 'w@s.whatsapp.net'), mockSock);

      expect(lastReply()).toMatch(/Random Groups \(of 3\)/);
    });

    it('new teams after a promotion replace an automatic draw still waiting to be sent', async () => {
      service.createEvent(chatId, 'Party', 2, adminId);
      for (let i = 1; i <= 2; i++) service.joinEvent(chatId, `u${i}@s.whatsapp.net`, `User ${i}`);
      service.joinEvent(chatId, 'w@s.whatsapp.net', 'Waiting');
      db.setGroupsTriggered(db.getActiveEvent(chatId)!.id, 'unsent teams');
      service.leaveEvent(chatId, 'u1@s.whatsapp.net');

      await handler.handleCommand(createMockMsg('!join', false, 'w@s.whatsapp.net'), mockSock);

      expect(db.getActiveEvent(chatId)!.pending_draw_text).toBeNull();
    });

    it('!groups replaces an automatic draw still waiting to be sent, once its own teams are out', async () => {
      adminSock();
      service.createEvent(chatId, 'Party', 6, adminId);
      for (let i = 1; i <= 6; i++) service.joinEvent(chatId, `u${i}@s.whatsapp.net`, `User ${i}`);
      db.setGroupsTriggered(db.getActiveEvent(chatId)!.id, 'unsent teams');

      mockSock.sendMessage.mockRejectedValueOnce(new Error('Connection Closed')).mockRejectedValueOnce(new Error('Connection Closed'));
      await handler.handleCommand(createMockMsg('!groups', true, adminId), mockSock).catch(() => {});
      expect(db.getActiveEvent(chatId)!.pending_draw_text).toBe('unsent teams');

      await handler.handleCommand(createMockMsg('!groups', true, adminId), mockSock);
      expect(db.getActiveEvent(chatId)!.pending_draw_text).toBeNull();
    });
  });

  describe('!autogroup', () => {
    const adminSock = () => mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
    const lastReply = () => mockSock.sendMessage.mock.calls.at(-1)?.[1]?.text as string;

    it('lets an admin set the offset', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autogroup 1h30m', true, adminId), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBe(90);
      expect(lastReply()).toContain('1h 30m');
    });

    it('turns it off', async () => {
      adminSock();
      db.setAutoGroupOffsetMin(chatId, 60);

      await handler.handleCommand(createMockMsg('!autogroup off', true, adminId), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBeNull();
      expect(lastReply()).toContain('off');
    });

    it('shows the current setting to anyone', async () => {
      db.setAutoGroupOffsetMin(chatId, 480);

      await handler.handleCommand(createMockMsg('!autogroup', true, 'member@s.whatsapp.net'), mockSock);

      expect(lastReply()).toContain('8h');
      expect(db.getAutoGroupOffsetMin(chatId)).toBe(480);
    });

    it('refuses a non-admin who tries to change it', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: 'member@s.whatsapp.net', admin: null }] });

      await handler.handleCommand(createMockMsg('!autogroup 1h', true, 'member@s.whatsapp.net'), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBeNull();
      expect(lastReply()).toContain('admin');
    });

    it.each(['soon', '0m', '1d', '5'])('rejects %s with the usage text', async value => {
      adminSock();

      await handler.handleCommand(createMockMsg(`!autogroup ${value}`, true, adminId), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBeNull();
      expect(lastReply()).toContain('Usage: !autogroup');
    });

    it('accepts the Spanish alias and answers in Spanish', async () => {
      adminSock();
      db.setLocale(chatId, 'es');

      await handler.handleCommand(createMockMsg('!autogrupos 2h', true, adminId), mockSock);

      expect(db.getAutoGroupOffsetMin(chatId)).toBe(120);
      expect(lastReply()).toContain('Grupos automáticos');
    });
  });

  describe('!autorepeat', () => {
    const adminSock = () => mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: adminId, admin: 'admin' }] });
    const lastReply = () => mockSock.sendMessage.mock.calls.at(-1)?.[1]?.text as string;

    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });

      await handler.handleCommand(createMockMsg('!autorepeat 1w'), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBeNull();
      expect(lastReply()).toContain('Only group admins');
    });

    it('turns it on with a period', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autorepeat 2w', true, adminId), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBe(14);
      expect(lastReply()).toContain('2 weeks');
    });

    it('accepts the Spanish alias', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autorepetir 3d', true, adminId), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBe(3);
    });

    it('turns it off', async () => {
      adminSock();
      db.setAutoRepeatDays(chatId, 7);

      await handler.handleCommand(createMockMsg('!autorepeat off', true, adminId), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBeNull();
      expect(lastReply()).toContain('off');
    });

    it('shows the current setting to anyone, without changing it', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });
      db.setAutoRepeatDays(chatId, 7);

      await handler.handleCommand(createMockMsg('!autorepeat'), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBe(7);
      expect(lastReply()).toContain('1 week');
    });

    it('says it is off when nothing is set', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autorepeat', true, adminId), mockSock);

      expect(lastReply()).toContain('off');
    });

    it('rejects an absurdly long period', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autorepeat 100000000d', true, adminId), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBeNull();
      expect(lastReply()).toContain('Usage: !autorepeat');
    });

    it('shows usage on a bad period', async () => {
      adminSock();

      await handler.handleCommand(createMockMsg('!autorepeat banana', true, adminId), mockSock);

      expect(db.getAutoRepeatDays(chatId)).toBeNull();
      expect(lastReply()).toContain('Usage: !autorepeat');
    });
  });

  describe('!reminders', () => {
    it('should deny non-admin', async () => {
      mockSock.groupMetadata.mockResolvedValue({ participants: [{ id: userId, admin: null }] });

      await handler.handleCommand(createMockMsg('!reminders off'), mockSock);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Only group admins')
      }), expect.anything());
    });

    it('should enable reminders', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      db.setRemindersEnabled(chatId, false);

      const msg = createMockMsg('!reminders on', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getRemindersEnabled(chatId)).toBe(true);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('enabled')
      }), expect.anything());
    });

    it('should disable reminders', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!reminders off', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getRemindersEnabled(chatId)).toBe(false);
      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('disabled')
      }), expect.anything());
    });

    it('should show usage for invalid arg', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!reminders maybe', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(mockSock.sendMessage).toHaveBeenCalledWith(chatId, expect.objectContaining({
        text: expect.stringContaining('Usage')
      }), expect.anything());
    });

    it('should not overwrite existing locale when toggling reminders', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      db.setLocale(chatId, 'es');

      const msg = createMockMsg('!reminders off', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getLocale(chatId)).toBe('es');
    });

    it('should support Spanish alias !recordatorios', async () => {
      mockSock.groupMetadata.mockResolvedValue({
        participants: [{ id: adminId, admin: 'admin' }]
      });

      const msg = createMockMsg('!recordatorios off', true, adminId);
      await handler.handleCommand(msg, mockSock);

      expect(db.getRemindersEnabled(chatId)).toBe(false);
    });
  });
});

describe('CommandHandler participation cheers', () => {
  let db: DatabaseManager;
  let service: EventService;
  let handler: CommandHandler;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';
  const userId = 'user@s.whatsapp.net';

  const mockSock: any = {
    user: { id: adminId },
    groupMetadata: vi.fn(),
    sendMessage: vi.fn(send)
  };

  const createMockMsg = (text: string): any => ({
    key: { remoteJid: chatId, fromMe: false, participant: userId },
    message: { conversation: text },
    pushName: 'Test User'
  });

  /** All message bodies the bot sent, in order. */
  const sentTexts = (): string[] => mockSock.sendMessage.mock.calls.map((c: any) => c[1].text as string);

  /** Records a concluded past event, optionally with the user attending. */
  function pastEvent(attended: boolean, weekOffset: number) {
    const eventAt = new Date(Date.UTC(2026, 0, 1) + weekOffset * 7 * 24 * 60 * 60 * 1000).toISOString();
    const eventId = Number(db.createEvent(chatId, `Week ${weekOffset}`, 10, true, adminId, eventAt, 'UTC'));
    if (attended) db.addParticipant(eventId, userId, 'Test User', 'joined');
    db.concludeEvent(eventId);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    handler = new CommandHandler(service, db);
  });

  it('sends a first-timer cheer alongside the status board', async () => {
    service.createEvent(chatId, 'Test Event', 5, adminId);
    await handler.handleCommand(createMockMsg('!join'), mockSock);

    const texts = sentTexts();
    expect(texts.some(t => t.includes('new arrival'))).toBe(true);
    // The status board must still be posted, and before the cheer.
    expect(texts[0]).toContain('Test Event');
    expect(texts).toHaveLength(2);
  });

  it('mentions the user in the cheer so they get notified', async () => {
    service.createEvent(chatId, 'Test Event', 5, adminId);
    await handler.handleCommand(createMockMsg('!join'), mockSock);

    const cheerCall = mockSock.sendMessage.mock.calls.find((c: any) => c[1].text.includes('new arrival'));
    expect(cheerCall[1].mentions).toEqual([userId]);
  });

  it('cheers in the group language', async () => {
    db.setLocale(chatId, 'es');
    service.createEvent(chatId, 'Test Event', 5, adminId);
    await handler.handleCommand(createMockMsg('!join'), mockSock);

    expect(sentTexts().some(t => t.includes('nueva incorporación'))).toBe(true);
  });

  it('renders the absence gap in the group language', async () => {
    db.setLocale(chatId, 'es');
    pastEvent(true, 0);
    pastEvent(false, 1);
    pastEvent(false, 2);
    pastEvent(false, 3);
    service.createEvent(chatId, 'Test Event', 5, adminId);
    await handler.handleCommand(createMockMsg('!join'), mockSock);

    const cheer = sentTexts().find(t => t.includes('Ha vuelto'));
    expect(cheer).toBeDefined();
    expect(cheer).toMatch(/tras \d+ (semanas?|meses|mes) fuera/);
  });

  it('sends no cheer for an unremarkable join', async () => {
    pastEvent(true, 0);
    pastEvent(false, 1);
    service.createEvent(chatId, 'Test Event', 5, adminId);
    await handler.handleCommand(createMockMsg('!join'), mockSock);

    expect(sentTexts()).toHaveLength(1);
  });

  it('warns about the lost streak when leaving', async () => {
    pastEvent(true, 0);
    service.createEvent(chatId, 'Test Event', 5, adminId);
    service.joinEvent(chatId, userId, 'Test User');
    mockSock.sendMessage.mockClear();

    await handler.handleCommand(createMockMsg('!leave'), mockSock);

    const warning = sentTexts().find(t => t.includes('streak of'));
    expect(warning).toContain('streak of 2');
  });

  it('still posts the status board when a leave loses a streak', async () => {
    pastEvent(true, 0);
    service.createEvent(chatId, 'Test Event', 5, adminId);
    service.joinEvent(chatId, userId, 'Test User');
    mockSock.sendMessage.mockClear();

    await handler.handleCommand(createMockMsg('!leave'), mockSock);
    expect(sentTexts()[0]).toContain('Test Event');
  });

  it('does not let a failed cheer send suppress the join confirmation', async () => {
    service.createEvent(chatId, 'Test Event', 5, adminId);
    // First two calls are the quoted status reply; make every later send fail.
    let call = 0;
    mockSock.sendMessage.mockImplementation(async () => {
      call += 1;
      if (call > 1) throw new Error('send failed');
      return {};
    });

    await expect(handler.handleCommand(createMockMsg('!join'), mockSock)).resolves.not.toThrow();
    expect(call).toBeGreaterThan(1);
  });
});

describe('CommandHandler date locale', () => {
  pinToday();

  let db: DatabaseManager;
  let service: EventService;
  let handler: CommandHandler;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';

  const mockSock: any = {
    user: { id: adminId },
    groupMetadata: vi.fn(),
    sendMessage: vi.fn(send)
  };

  const adminMsg = (text: string): any => ({
    key: { remoteJid: chatId, fromMe: false, participant: adminId },
    message: { conversation: text },
    pushName: 'Admin User'
  });

  const lastText = (): string => {
    const calls = mockSock.sendMessage.mock.calls;
    return calls[calls.length - 1][1].text as string;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    handler = new CommandHandler(service, db);
    mockSock.groupMetadata.mockResolvedValue({
      participants: [{ id: adminId, admin: 'admin' }]
    });
  });

  it('formats the scheduled date in Spanish when the group is Spanish', async () => {
    db.setLocale(chatId, 'es');
    await handler.handleCommand(adminMsg('!crear "Partido" 12 2026-09-07 19:00 Europe/Madrid'), mockSock);

    const text = lastText();
    expect(text).toContain('lunes');
    expect(text).toContain('septiembre');
    expect(text).not.toContain('Monday');
    expect(text).not.toContain('September');
  });

  it('formats the scheduled date in English when the group is English', async () => {
    await handler.handleCommand(adminMsg('!create "Match" 12 2026-09-07 19:00 Europe/Madrid'), mockSock);

    const text = lastText();
    expect(text).toContain('Monday');
    expect(text).toContain('September');
  });

  it('formats a rescheduled date in the group language', async () => {
    db.setLocale(chatId, 'es');
    await handler.handleCommand(adminMsg('!crear "Partido" 12'), mockSock);
    mockSock.sendMessage.mockClear();

    await handler.handleCommand(adminMsg('!reprogramar 2026-09-07 19:00 Europe/Madrid'), mockSock);

    const text = lastText();
    expect(text).toContain('septiembre');
    expect(text).not.toContain('September');
  });
});

describe('CommandHandler !conclude', () => {
  let db: DatabaseManager;
  let service: EventService;
  let handler: CommandHandler;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';
  const userId = 'user@s.whatsapp.net';

  const mockSock: any = {
    user: { id: adminId },
    groupMetadata: vi.fn(),
    sendMessage: vi.fn(send)
  };

  const msgFrom = (text: string, participant: string): any => ({
    key: { remoteJid: chatId, fromMe: false, participant },
    message: { conversation: text },
    pushName: 'Someone'
  });

  const lastText = (): string => {
    const calls = mockSock.sendMessage.mock.calls;
    return calls[calls.length - 1][1].text as string;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    handler = new CommandHandler(service, db);
    mockSock.groupMetadata.mockResolvedValue({
      participants: [{ id: adminId, admin: 'admin' }, { id: userId, admin: null }]
    });
  });

  it('concludes the active event for an admin', async () => {
    service.createEvent(chatId, 'Padel Tuesday', 8, adminId);

    await handler.handleCommand(msgFrom('!conclude', adminId), mockSock);

    expect(lastText()).toContain('Padel Tuesday');
    expect(db.getActiveEvent(chatId)).toBeUndefined();
  });

  it('accepts the Spanish alias', async () => {
    db.setLocale(chatId, 'es');
    service.createEvent(chatId, 'Padel Martes', 8, adminId);

    await handler.handleCommand(msgFrom('!concluir', adminId), mockSock);

    expect(lastText()).toContain('concluido');
    expect(db.getActiveEvent(chatId)).toBeUndefined();
  });

  it('refuses a non-admin', async () => {
    service.createEvent(chatId, 'Padel Tuesday', 8, adminId);

    await handler.handleCommand(msgFrom('!conclude', userId), mockSock);

    expect(lastText()).toBe('Only group admins can do this.');
    expect(db.getActiveEvent(chatId)).toBeDefined();
  });

  it('reports when there is nothing to conclude', async () => {
    await handler.handleCommand(msgFrom('!conclude', adminId), mockSock);
    expect(lastText()).toBe('No active event to conclude.');
  });

  it('closes an untimed event, which the scheduler never would', async () => {
    // The scheduler only auto-concludes events that have a date, so without
    // !conclude an untimed event never leaves 'active' at all. Note this does
    // not put it into participation history: getParticipationHistory still
    // filters on event_at IS NOT NULL.
    service.createEvent(chatId, 'Untimed', 8, adminId);
    service.joinEvent(chatId, userId, 'Someone');

    await handler.handleCommand(msgFrom('!conclude', adminId), mockSock);

    const event = ((db as any).db.prepare(
      `SELECT id, status FROM events WHERE chat_id = ? ORDER BY id DESC LIMIT 1`
    ).get(chatId)) as { id: number; status: string };
    expect(event.status).toBe('concluded');
  });

  it('allows creating the next event after concluding', async () => {
    service.createEvent(chatId, 'First', 8, adminId);
    await handler.handleCommand(msgFrom('!conclude', adminId), mockSock);

    const result = service.createEvent(chatId, 'Second', 8, adminId);
    expect(result.success).toBe(true);
  });
});

describe('CommandHandler renders a reply in one language', () => {
  pinToday();

  let db: DatabaseManager;
  let service: EventService;
  let handler: CommandHandler;

  const chatId = '12345@g.us';
  const adminId = 'admin@s.whatsapp.net';

  const adminMsg = (text: string): any => ({
    key: { remoteJid: chatId, fromMe: false, participant: adminId },
    message: { conversation: text },
    pushName: 'Admin User'
  });

  beforeEach(() => {
    vi.clearAllMocks();
    db = new DatabaseManager(':memory:');
    service = new EventService(db);
    handler = new CommandHandler(service, db);
  });

  it('does not mix languages when the locale changes mid-command', async () => {
    // isAdmin awaits a network round trip. A !lang command arriving in another
    // batch during that await changes the stored locale, so the handler's
    // snapshot and the service's own read can disagree, splitting one reply
    // across two languages.
    const racingSock: any = {
      user: { id: adminId },
      sendMessage: vi.fn(send),
      groupMetadata: vi.fn().mockImplementation(async () => {
        db.setLocale(chatId, 'es');
        return { participants: [{ id: adminId, admin: 'admin' }] };
      })
    };

    await handler.handleCommand(adminMsg('!create "Partido" 12 2026-09-07 19:00 Europe/Madrid'), racingSock);

    const text = racingSock.sendMessage.mock.calls[0][1].text as string;
    const hasSpanish = text.includes('Plazas') || text.includes('septiembre');
    const hasEnglish = text.includes('Slots') || text.includes('September');
    expect(hasSpanish && hasEnglish).toBe(false);
  });
});
