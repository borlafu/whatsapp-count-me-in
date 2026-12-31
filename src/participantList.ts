import { holdsSpot, type Participant } from './Database.js';
import { t, type Locale } from './i18n.js';
import { listedName } from './memberNames.js';

/** The numbered sign-ups and waitlist of an event, with the @mentions their names need. */
export function formatParticipantList(participants: Participant[], contactNames: Map<string, string>, locale: Locale): { text: string; mentions: string[] } {
  const joined = participants.filter(p => holdsSpot(p.status));
  const waitlisted = participants.filter(p => p.status === 'waitlisted');
  const mentions: string[] = [];
  const displayName = (p: Participant) => {
    // Guests have no WhatsApp account to mention: their name is what was typed.
    if (p.invited_by) return t(locale, 'statusGuest', p.user_name, p.invited_by_name || 'Admin');
    const { name, mention } = listedName(p.user_id, p.user_name, contactNames);
    if (mention) mentions.push(mention);
    return name;
  };

  let text = `${t(locale, 'statusParticipants')}\n`;
  joined.forEach((p, i) => {
    text += `${i + 1}. ${displayName(p)} ${p.status === 'pending_promotion' ? t(locale, 'statusPendingTag') : ''}\n`;
  });
  if (waitlisted.length > 0) {
    text += `\n${t(locale, 'statusWaitlist')}\n`;
    waitlisted.forEach((p, i) => {
      text += `${i + 1}. ${displayName(p)}\n`;
    });
  }
  return { text, mentions };
}
