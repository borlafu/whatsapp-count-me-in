import { describe, it, expect } from 'vitest';
import { pairArgsWithMentions } from '../results.js';

const member = (name: string) => ({ jids: [`${name.toLowerCase()}@s.whatsapp.net`], name });

describe('pairArgsWithMentions', () => {
  it('turns every @mention token into the matching resolved member, in order', () => {
    const targets = pairArgsWithMentions(['@1', '@2', '@3', '@4'], ['Ana', 'Luis', 'Marta', 'Pepe'].map(member));

    expect(targets!.map(t => t.name)).toEqual(['Ana', 'Luis', 'Marta', 'Pepe']);
    expect(targets![0]!.userIds).toEqual(['ana@s.whatsapp.net']);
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
    const targets = pairArgsWithMentions(['@1', 'Guest Name', '@2', 'Pepe'], [member('Ana'), member('Marta')]);

    expect(targets!.map(t => t.name)).toEqual(['Ana', 'Guest Name', 'Marta', 'Pepe']);
    expect(targets![1]!.userIds).toEqual([]);
  });

  it('reads a mention the client wrapped in isolate marks as one slot, even with spaces', () => {
    const targets = pairArgsWithMentions(['⁨@Ana', 'López⁩', '⁨Luis⁩', 'Marta', 'Pepe'], [member('Ana'), member('Luis')]);

    expect(targets!.map(t => t.name)).toEqual(['Ana', 'Luis', 'Marta', 'Pepe']);
  });

  it('refuses when the @ tokens and the real mentions do not line up, rather than shift every slot', () => {
    // "@Ana" typed by hand: WhatsApp linked only the other three.
    expect(pairArgsWithMentions(['@Ana', '@1', '@2', '@3'], ['Bea', 'Cris', 'Dan'].map(member))).toBeNull();
    expect(pairArgsWithMentions(['@Pepe'], [])).toBeNull();
  });
});
