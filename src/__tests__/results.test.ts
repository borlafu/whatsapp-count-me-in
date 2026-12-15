import { describe, it, expect } from 'vitest';
import { pairArgsWithMentions } from '../results.js';

const DIGITS: Record<string, string> = { Ana: '111', Luis: '222', Marta: '333', Pepe: '444', Bea: '555', Cris: '666', Dan: '777' };
// Members go by a phone-number id and a LID; a mention's text carries either one's digits.
const member = (name: string) => ({ jids: [`${DIGITS[name]}@s.whatsapp.net`, `9${DIGITS[name]}@lid`], name });

describe('pairArgsWithMentions', () => {
  it('turns every @mention token into the matching resolved member, in order', () => {
    const targets = pairArgsWithMentions(['@111', '@222', '@333', '@444'], ['Ana', 'Luis', 'Marta', 'Pepe'].map(member));

    expect(targets!.map(t => t.name)).toEqual(['Ana', 'Luis', 'Marta', 'Pepe']);
    expect(targets![0]!.userIds).toEqual(['111@s.whatsapp.net', '9111@lid']);
  });

  it('follows the order typed, not the order WhatsApp lists the mentions in', () => {
    // Seen live: the mention list came back in a different order from the text,
    // which handed gold to the couple typed second.
    const targets = pairArgsWithMentions(['@111', '@9222', '@333', '@444'], ['Marta', 'Pepe', 'Ana', 'Luis'].map(member));

    expect(targets!.map(t => t.name)).toEqual(['Ana', 'Luis', 'Marta', 'Pepe']);
  });

  it('treats plain words as typed names with no ids', () => {
    const targets = pairArgsWithMentions(['Ana', 'Luis', 'Marta', 'Pepe'], []);

    expect(targets).toEqual([
      { userIds: [], name: 'Ana' },
      { userIds: [], name: 'Luis' },
      { userIds: [], name: 'Marta' },
      { userIds: [], name: 'Pepe' },
    ]);
  });

  it('keeps the slot order when mentions and typed guest names are mixed', () => {
    const targets = pairArgsWithMentions(['@333', 'Guest Name', '@111', 'Pepe'], [member('Ana'), member('Marta')]);

    expect(targets!.map(t => t.name)).toEqual(['Marta', 'Guest Name', 'Ana', 'Pepe']);
    expect(targets![1]!.userIds).toEqual([]);
  });

  it('reads a mention the client wrapped in isolate marks as one slot, even with spaces', () => {
    const targets = pairArgsWithMentions(['⁨Luis⁩', '⁨@Ana', 'López⁩', 'Marta', 'Pepe'], [member('Ana'), member('Luis')]);

    expect(targets!.map(t => t.name)).toEqual(['Luis', 'Ana', 'Marta', 'Pepe']);
  });

  it('refuses when the @ tokens and the real mentions do not line up, rather than shift every slot', () => {
    // "@Ana" typed by hand: WhatsApp linked only the other three.
    expect(pairArgsWithMentions(['@Ana', '@555', '@666', '@777'], ['Bea', 'Cris', 'Dan'].map(member))).toBeNull();
    // The same person mentioned twice is two tokens for one mention.
    expect(pairArgsWithMentions(['@555', '@555'], [member('Bea')])).toBeNull();
    expect(pairArgsWithMentions(['@Pepe'], [])).toBeNull();
  });
});
