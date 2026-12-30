import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { generateWAMessageFromContent, generateWAMessageContent, getInteractiveResponse, type WAMessage, type WASocket } from '@whiskeysockets/baileys';
import { MAX_BUTTON_BODY, offerButtons, parseButtonId, sendText, eventButtons } from '../buttons.js';
import { DatabaseManager } from '../Database.js';

const chatId = '12345@g.us';
const admin = 'admin@s.whatsapp.net';

afterEach(() => vi.unstubAllEnvs());

describe('parseButtonId', () => {
  it('reads back the action and event of the buttons it builds', () => {
    const ids = offerButtons(42, 'en').map(b => parseButtonId(b.id));

    expect(ids).toEqual([{ action: 'confirm', eventId: 42 }, { action: 'decline', eventId: 42 }]);
  });

  it.each([undefined, '', '!cancel', 'cmi:cancel:1', 'cmi:join:', 'cmi:join:1x', 'cmi:join:1:2', 'other:join:1', 'cmi:constructor:1'])(
    'rejects %s',
    id => expect(parseButtonId(id)).toBeUndefined(),
  );
});

describe('eventButtons', () => {
  let db: DatabaseManager;
  beforeEach(() => {
    db = new DatabaseManager(':memory:');
    vi.stubEnv('BUTTON_CHATS', '*');
  });

  const actions = () => eventButtons(db, chatId, 'en').map(b => parseButtonId(b.id)?.action);

  it.each(['', 'other@g.us', '  '])('offers no private menu when BUTTON_CHATS is "%s"', value => {
    vi.stubEnv('BUTTON_CHATS', value);
    db.createEvent(chatId, 'Padel', 1, true, admin);
    expect(actions()).toEqual(['join']);
  });

  it('offers the private menu to the groups BUTTON_CHATS lists', () => {
    vi.stubEnv('BUTTON_CHATS', `other@g.us, ${chatId}`);
    db.createEvent(chatId, 'Padel', 1, true, admin);
    expect(actions()).toEqual(['join', 'menu']);
  });

  it('offers a sign-up while there are spots and the waitlist once full', () => {
    db.createEvent(chatId, 'Padel', 1, true, admin);
    const event = db.getActiveEvent(chatId)!;
    expect(eventButtons(db, chatId, 'es')).toEqual([
      { id: `cmi:join:${event.id}`, text: '✅ Me apunto' },
      { id: `cmi:menu:${event.id}`, text: '⚙️ Mis opciones' },
    ]);

    db.addParticipant(event.id, 'a@s.whatsapp.net', 'Ana', 'joined');
    expect(eventButtons(db, chatId, 'es')).toMatchObject([
      { id: `cmi:join:${event.id}`, text: '⏳ Lista de espera' },
      { id: `cmi:menu:${event.id}` },
    ]);
  });

  it('keeps only the menu once sign-ups are closed, and nothing without an event', () => {
    expect(eventButtons(db, chatId, 'en')).toEqual([]);
    db.createEvent(chatId, 'Padel', 1, true, admin);
    db.setGroupsTriggered(db.getActiveEvent(chatId)!.id);
    expect(eventButtons(db, chatId, 'en').map(b => parseButtonId(b.id)?.action)).toEqual(['menu']);
  });
});

describe('sendText', () => {
  const sendMessage = vi.fn();
  const sock = { sendMessage } as unknown as WASocket;
  const buttons = offerButtons(1, 'en');
  const plain = { text: 'hi', mentions: [admin] };

  beforeEach(() => { sendMessage.mockReset().mockResolvedValue(undefined); });

  it('sends a text with its buttons', async () => {
    await sendText(sock, chatId, { ...plain, buttons });
    expect(sendMessage.mock.calls).toEqual([[chatId, { replyButtons: { body: 'hi', buttons }, mentions: [admin] }, undefined]]);
  });

  it('sends plain text when there are no buttons or the text is too long for them', async () => {
    const text = 'x'.repeat(MAX_BUTTON_BODY + 1);
    await sendText(sock, chatId, { ...plain, buttons: [] });
    await sendText(sock, chatId, { text, buttons });
    expect(sendMessage.mock.calls.map(c => c[1])).toEqual([plain, { text, mentions: [] }]);
  });

  it('falls back to plain text when the message with buttons fails', async () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    sendMessage.mockRejectedValueOnce(new Error('400'));
    await sendText(sock, chatId, { ...plain, buttons });
    expect(sendMessage.mock.calls[1]![1]).toEqual(plain);
  });
});

/** Runs the real library, so an upgrade that changes the wire format fails here. */
describe('Baileys contract', () => {
  it('builds native flow quick replies that keep the ids, the mentions and the quote', async () => {
    const buttons = offerButtons(7, 'en');
    const content = await generateWAMessageContent(
      { replyButtons: { body: 'hi', buttons }, mentions: [admin] },
      { upload: async () => { throw new Error('no media expected'); } },
    );
    const quoted = { key: { remoteJid: chatId, id: 'Q1', participant: admin }, message: { conversation: '!leave' } } as WAMessage;
    const sent = generateWAMessageFromContent(chatId, content, { userJid: admin, quoted }).message!.interactiveMessage!;

    expect(sent.body?.text).toBe('hi');
    expect(sent.nativeFlowMessage?.buttons?.map(b => JSON.parse(b.buttonParamsJson!).id)).toEqual(buttons.map(b => b.id));
    expect(sent.contextInfo?.mentionedJid).toEqual([admin]);
    expect(sent.contextInfo?.stanzaId).toBe('Q1');
  });

  it('reads a tap, also inside a disappearing message', () => {
    const tap = { templateButtonReplyMessage: { selectedId: 'cmi:join:7', selectedDisplayText: 'x' } };
    for (const message of [tap, { ephemeralMessage: { message: tap } }]) {
      expect(parseButtonId(getInteractiveResponse(message)?.id)).toEqual({ action: 'join', eventId: 7 });
    }
  });
});
