export type Locale = 'en' | 'es';

export interface MessageTemplates {
  // Admin
  adminOnly: () => string;

  // Language
  langChanged: (lang: string) => string;
  langUsage: () => string;
  langInvalid: () => string;

  // Create
  createUsage: () => string;
  eventCreated: (title: string, slots: number) => string;
  eventScheduled: (title: string, slots: number, dateStr: string) => string;
  activeEventExists: () => string;
  eventInPast: () => string;

  // Argument safeguards
  unexpectedArgs: (extra: string, usage: string) => string;
  unknownCommand: (typed: string, suggestion: string) => string;

  // Buttons
  buttonJoin: () => string;
  buttonJoinWaitlist: () => string;
  buttonConfirm: () => string;
  buttonDecline: () => string;
  buttonStale: () => string;
  buttonNotYours: () => string;
  buttonMenu: () => string;
  buttonLeave: () => string;
  buttonStatus: () => string;
  buttonHelp: () => string;

  // Commands named only where a message goes without its buttons
  hintJoin: () => string;
  hintAnswerOffer: () => string;
  helpInGroup: () => string;

  // Private menu
  menuJoined: () => string;
  menuWaitlisted: () => string;
  menuPending: () => string;
  menuNotSignedUp: () => string;
  menuCommands: () => string;
  menuGroup: (name: string) => string;
  menuStale: () => string;
  menuNotSent: () => string;

  // Join
  joinUsage: () => string;
  waitlistUsage: () => string;
  noActiveEvent: () => string;
  alreadyJoined: () => string;
  alreadyWaitlisted: () => string;
  joined: (mention: string, title: string) => string;
  joinedWaitlist: (mention: string, title: string) => string;
  confirmedSpot: (mention: string, title: string) => string;
  eventFullNoWaitlist: () => string;
  registrationsClosed: () => string;

  // Leave
  leaveUsage: () => string;
  notSignedUp: () => string;
  leaveLockedNoWaitlist: () => string;
  withdrawn: (mention: string, title: string) => string;
  guestWithdrawn: (guestName: string, title: string, inviterName: string) => string;
  notAuthorizedToLeave: () => string;
  leaveIndexInvalid: () => string;
  leaveNameNotFound: (name: string) => string;
  leaveNameAmbiguous: (name: string, options: string) => string;

  // Resize
  resizeUsage: () => string;
  resizeInvalidSlots: () => string;
  eventResized: (title: string, slots: number) => string;

  // Rename
  renameUsage: () => string;
  eventRenamed: (oldTitle: string, newTitle: string) => string;

  // Cancel
  cancelUsage: () => string;
  concludeUsage: () => string;
  noActiveEventCancel: () => string;
  noActiveEventConclude: () => string;
  concludeBeforeEventTime: () => string;
  eventCancelled: (title: string) => string;
  eventConcluded: (title: string) => string;

  // Status
  statusUsage: () => string;
  statsUsage: () => string;
  statsEmpty: () => string;
  statsHeader: (total: number) => string;
  statsRow: (marker: string, name: string, attended: number, total: number, streak: number) => string;
  statsYou: (rank: number, attended: number, total: number, streak: number) => string;

  // Pool results
  resultUsage: () => string;
  resultNoEvent: () => string;
  resultNone: (title: string) => string;
  resultPodium: (title: string, date: string, gold: string, silver: string) => string;
  resultNeedsFour: () => string;
  resultNotFound: (name: string, title: string) => string;
  resultAmbiguous: (name: string, options: string) => string;
  resultDuplicate: (name: string) => string;
  resultMentionMismatch: () => string;
  medalsUsage: () => string;
  medalsEmpty: () => string;
  medalsHeader: (pools: number) => string;
  medalsRow: (marker: string, name: string, medals: string) => string;
  medalsYou: (rank: number, medals: string) => string;
  noActiveEventStatus: () => string;
  statusHeader: (title: string) => string;
  statusSlots: (joined: number, total: number) => string;
  statusParticipants: () => string;
  statusPendingTag: () => string;
  statusWaitlist: () => string;
  statusEventDate: (dateStr: string) => string;
  statusCountdown: (countdown: string) => string;
  statusCountdownSoon: () => string;

  // Promotion
  slotOpened: (mention: string, title: string) => string;
  promotionExpired: (mention: string, title: string) => string;
  promotionExpiredNext: (mention: string, title: string, nextMention: string) => string;

  // Invite
  inviteUsage: () => string;
  guestJoined: (guestName: string, inviterName: string, title: string) => string;
  guestJoinedWaitlist: (guestName: string, inviterName: string, title: string) => string;
  statusGuest: (guestName: string, inviterName: string) => string;

  // Groups
  groupsUsage: () => string;
  groupsHeader: (size: number) => string;
  groupLabel: (index: number) => string;
  groupsNotEnough: () => string;
  groupsInvalidSize: () => string;
  closedForGroups: (title: string) => string;

  // Repeat
  repeatUsage: () => string;
  noEventToRepeat: () => string;

  // Reschedule
  rescheduleUsage: () => string;
  eventRescheduled: (dateStr: string) => string;

  // Auto-repeat
  autoRepeatUsage: () => string;
  autoRepeatOn: (period: string) => string;
  autoRepeatOff: () => string;
  autoRepeatStatus: (period: string | null) => string;
  eventAutoRepeated: (title: string, slots: number, dateStr: string, period: string) => string;

  // Auto-group
  autoGroupUsage: () => string;
  autoGroupOn: (offset: string, size: number) => string;
  autoGroupOff: () => string;
  autoGroupStatus: (offset: string | null, size: number) => string;

  // Reminders
  remindersUsage: () => string;
  remindersOn: () => string;
  remindersOff: () => string;
  reminderMessage: (title: string, available: number, total: number, countdown: string) => string;

  // Resize promotion
  bulkPromoted: (names: string, title: string) => string;

  // Participation cheers
  cheerFirstTime: (mention: string) => string;
  cheerStreak: (mention: string, count: number) => string;
  cheerComeback: (mention: string, gap: string) => string;
  streakLost: (mention: string, count: number) => string;
  gapWeeks: (n: number) => string;
  gapMonths: (n: number) => string;

  // Help
  helpUsage: () => string;
  helpMessage: () => string;
}

const messages: Record<Locale, MessageTemplates> = {
  en: {
    adminOnly: () => 'Only group admins can do this.',
    langChanged: (lang) => `🌐 Language changed to *${lang === 'en' ? 'English' : 'Spanish'}*.`,
    langUsage: () => 'Usage: !lang en|es',
    langInvalid: () => 'Supported languages: en, es',
    createUsage: () => 'Usage: !create "Event Title" <slots> [YYYY-MM-DD HH:MM Timezone]',
    eventCreated: (title, slots) => `✅ Event "${title}" created!\nSlots: ${slots}`,
    eventScheduled: (title, slots, dateStr) => `✅ Event "${title}" created!\nSlots: ${slots}\n📅 ${dateStr}`,
    activeEventExists: () => 'There is already an active event in this group.',
    eventInPast: () => '⚠️ That date and time has already passed. Pick a future date for the event.',
    unexpectedArgs: (extra, usage) => `⚠️ I did not understand "${extra}", so I did nothing.\n${usage}`,
    unknownCommand: (typed, suggestion) => `❓ "${typed}" is not a command. Did you mean ${suggestion}?`,
    buttonJoin: () => "✅ I'm in",
    buttonJoinWaitlist: () => '⏳ Join waitlist',
    buttonConfirm: () => '✅ Confirm spot',
    buttonDecline: () => '❌ Decline',
    buttonStale: () => 'That button belongs to an earlier event. Use !status to see the current one.',
    buttonNotYours: () => 'That spot was offered to someone else. Use !join to sign up or !leave to withdraw.',
    buttonMenu: () => '⚙️ My options',
    buttonLeave: () => '🚪 Leave',
    buttonStatus: () => '📊 Event status',
    buttonHelp: () => '📖 All commands',
    hintJoin: () => 'Use !join to sign up.',
    hintAnswerOffer: () => 'Reply with !join to confirm or !leave to decline.',
    helpInGroup: () => 'These commands work in the group.',
    menuJoined: () => '✅ You are signed up.',
    menuWaitlisted: () => '⏳ You are on the waitlist.',
    menuPending: () => '🔔 A spot is waiting for your answer.',
    menuNotSignedUp: () => '❌ You are not signed up.',
    menuGroup: (name) => `👥 Group: ${name}`,
    menuStale: () => 'That button belongs to an earlier event. Use !status in the group to see the current one.',
    menuCommands: () => 'In the group you can also use !status, !leave and !help.',
    menuNotSent: () => "I couldn't message you in private. Use !join or !leave here.",
    joinUsage: () => 'Usage: !join — no arguments. To sign up someone else: !invite "Name" or !invite @member',
    waitlistUsage: () => 'Usage: !waitlist — no arguments.',
    noActiveEvent: () => 'No active event in this group.',
    alreadyJoined: () => 'You are already signed up.',
    alreadyWaitlisted: () => 'You are already on the waitlist.',
    joined: (mention, title) => `✅ @${mention}, you have joined "${title}".`,
    joinedWaitlist: (mention, title) => `⏳ @${mention}, you have been added to the waitlist for "${title}".`,
    confirmedSpot: (mention, title) => `✅ @${mention}, you have confirmed your spot in "${title}"!`,
    eventFullNoWaitlist: () => 'Sorry, the event is full and waitlist is disabled.',
    registrationsClosed: () => 'Registrations are closed for this event.',
    leaveUsage: () => 'Usage: !leave  |  !leave <number>  |  !leave "Name"  |  !leave @member',
    notSignedUp: () => 'You are not signed up for this event.',
    leaveLockedNoWaitlist: () => "You can't leave because there's no one on the waitlist to take your spot.",
    withdrawn: (mention, title) => `❌ @${mention}, you have withdrawn from "${title}".`,
    guestWithdrawn: (guestName, title, inviterName) => `❌ ${guestName} (inviter: ${inviterName}) has been withdrawn from "${title}".`,
    notAuthorizedToLeave: () => 'You can only remove yourself or your own guests.',
    leaveIndexInvalid: () => 'Invalid number. Please check the current !status.',
    leaveNameNotFound: (name) => `Nobody called "${name}" is signed up. Please check the current !status.`,
    leaveNameAmbiguous: (name, options) =>
      `"${name}" matches more than one person: ${options}. Use the number from !status instead, e.g. !leave 3.`,
    cancelUsage: () => 'Usage: !cancel — no arguments.',
    concludeUsage: () => 'Usage: !conclude — no arguments.',
    noActiveEventCancel: () => 'No active event to cancel.',
    noActiveEventConclude: () => 'No active event to conclude.',
    concludeBeforeEventTime: () => 'This event has not happened yet, so it cannot be concluded. It will close by itself at its scheduled time. Use !cancel to call it off, or !reschedule to move it.',
    eventCancelled: (title) => `🛑 Event "${title}" has been cancelled.`,
    eventConcluded: (title) => `🎉 Event "${title}" has concluded. Thanks for joining!`,
    resizeUsage: () => 'Usage: !resize <new_slots>',
    resizeInvalidSlots: () => 'Slots must be a positive number.',
    eventResized: (title, slots) => `✅ Event "${title}" updated to ${slots} slot(s).`,
    renameUsage: () => 'Usage: !rename "New Title"',
    eventRenamed: (oldTitle, newTitle) => `✅ Event renamed from "${oldTitle}" to "${newTitle}".`,
    statusUsage: () => 'Usage: !status — no arguments.',
    statsUsage: () => 'Usage: !stats — no arguments.',
    statsEmpty: () => 'No finished events with a date yet. Stats count scheduled events once they are over.',
    statsHeader: (total) => `📊 *Attendance* — ${total} finished ${total === 1 ? 'event' : 'events'}`,
    statsRow: (marker, name, attended, total, streak) => `${marker} ${name} — ${attended}/${total}${streak >= 2 ? ` · 🔥 ${streak}` : ''}`,
    statsYou: (rank, attended, total, streak) => `👤 You: #${rank} — ${attended}/${total}${streak >= 2 ? ` · 🔥 ${streak}` : ''}`,
    resultUsage: () => 'Usage: !result @gold1 @gold2 @silver1 @silver2 — the couple that won the top court first, then the couple that lost it. Typed names work too (quote a name with spaces). Without names it shows the last result.',
    resultNoEvent: () => 'No finished event yet. A result is recorded once the event is over.',
    resultNone: (title) => `No result recorded for "${title}" yet. Admins: !result @gold1 @gold2 @silver1 @silver2`,
    resultPodium: (title, date, gold, silver) => `🏆 *${title}*${date ? ` — ${date}` : ''}\n🥇 ${gold}\n🥈 ${silver}`,
    resultNeedsFour: () => 'A result needs exactly four players: the winning couple, then the runners-up. Usage: !result @gold1 @gold2 @silver1 @silver2',
    resultNotFound: (name, title) => `"${name}" did not play in "${title}". Use a name from that event or @mention them. Nothing was recorded.`,
    resultAmbiguous: (name, options) => `"${name}" matches more than one player: ${options}. Use a fuller name or @mention them. Nothing was recorded.`,
    resultDuplicate: (name) => `${name} is named twice. A result needs four different players. Nothing was recorded.`,
    resultMentionMismatch: () => 'An @name in that message is not a real mention, so the order of the players could be wrong. Pick each person from the @ list, or type their name without @. Nothing was recorded.',
    medalsUsage: () => 'Usage: !medals — no arguments.',
    medalsEmpty: () => 'No pool results recorded yet. Admins record one with !result after the pool.',
    medalsHeader: (pools) => `🏆 *Medals* — ${pools} ${pools === 1 ? 'pool' : 'pools'}`,
    medalsRow: (marker, name, medals) => `${marker} ${name} — ${medals}`,
    medalsYou: (rank, medals) => `👤 You: #${rank} — ${medals}`,
    noActiveEventStatus: () => 'No active event.',
    statusHeader: (title) => `📊 *${title}*`,
    statusSlots: (joined, total) => `Slots: ${joined}/${total}`,
    statusParticipants: () => '✅ *Participants:*',
    statusPendingTag: () => '(Pending)',
    statusWaitlist: () => '⏳ *Waitlist:*',
    statusEventDate: (dateStr) => `📅 ${dateStr}`,
    statusCountdown: (countdown) => `⏱ In ${countdown}`,
    statusCountdownSoon: () => `⏱ Starting soon!`,
    slotOpened: (mention, title) => `🔊 Attention @${mention}! A slot opened up for "${title}".`,
    promotionExpired: (mention, title) => `⏰ @${mention} did not confirm the spot in "${title}" in time, so it has been released.`,
    promotionExpiredNext: (mention, title, nextMention) => `⏰ @${mention} did not confirm the spot in "${title}" in time, so it passed to @${nextMention}.`,
    inviteUsage: () => 'Usage: !invite "Guest Name"',
    guestJoined: (guestName, inviterName, title) => `✅ ${guestName} (invited by ${inviterName}) has joined "${title}".`,
    guestJoinedWaitlist: (guestName, inviterName, title) => `⏳ ${guestName} (invited by ${inviterName}) has been added to the waitlist for "${title}".`,
    statusGuest: (guestName, inviterName) => `${guestName} (${inviterName}'s guest)`,
    groupsUsage: () => 'Usage: !groups [size]',
    groupsHeader: (size) => `Random Groups (of ${size}):`,
    groupLabel: (index) => `Group ${index}:`,
    groupsNotEnough: () => 'Need at least 2 joined participants to form groups.',
    groupsInvalidSize: () => 'Group size must be a number 2 or greater. Usage: !groups [size]',
    closedForGroups: (title) => `🔒 Registrations for "${title}" are now closed. Here are the groups:`,
    repeatUsage: () => 'Usage: !repeat [Nd|Nw] — e.g. !repeat, !repeat 2w, !repeat 3d (default 1w)',
    noEventToRepeat: () => 'No previous scheduled event to repeat in this group.',
    rescheduleUsage: () => 'Usage: !reschedule YYYY-MM-DD HH:MM Timezone',
    eventRescheduled: (dateStr) => `📅 Event rescheduled to ${dateStr}.`,
    autoRepeatUsage: () => 'Usage: !autorepeat [Nd|Nw|off] — e.g. !autorepeat 1w, !autorepeat off',
    autoRepeatOn: (period) => `🔁 Auto-repeat on: when an event reaches its start time, the next one is created ${period} later. Cancelling an event stops the series.`,
    autoRepeatOff: () => '🔁 Auto-repeat is off.',
    autoRepeatStatus: (period) => period === null
      ? '🔁 Auto-repeat is off. Admins can turn it on with !autorepeat 1w.'
      : `🔁 Auto-repeat is on: every ${period}. Admins can change it with !autorepeat [Nd|Nw|off].`,
    eventAutoRepeated: (title, slots, dateStr, period) => `🔁 Auto-repeat (every ${period}): next "${title}" is ready!\nSlots: ${slots}\n📅 ${dateStr}`,
    autoGroupUsage: () => 'Usage: !autogroup [Xh|XhYm] [size] or !autogroup off — e.g. !autogroup 1h, !autogroup 90m 4, !autogroup off. Size is 2 or more.',
    autoGroupOn: (offset, size) => `👥 Auto-groups on: ${offset} before an event starts, sign-ups close and teams of ${size} are drawn.`,
    autoGroupOff: () => '👥 Auto-groups are off.',
    autoGroupStatus: (offset, size) => offset === null
      ? `👥 Auto-groups are off (teams of ${size}). Admins can turn them on with !autogroup 1h.`
      : `👥 Auto-groups are on: ${offset} before an event starts, teams of ${size}. Admins can change it with !autogroup [Xh|XhYm] [size] or !autogroup off.`,
    remindersUsage: () => 'Usage: !reminders on|off',
    remindersOn: () => '🔔 Daily reminders enabled.',
    remindersOff: () => '🔕 Daily reminders disabled.',
    reminderMessage: (title, available, total, countdown) =>
      `🔔 *Reminder: "${title}"*\nSlots available: ${available}/${total}\n⏱ ${countdown} to go!`,
    bulkPromoted: (names, title) => `🎉 The following people have been automatically promoted to "${title}": ${names}`,
    cheerFirstTime: (mention) => `🎉 We have a new arrival! Welcome, @${mention}!`,
    cheerStreak: (mention, count) => `🔥 @${mention} has joined ${count} times in a row — on a roll!`,
    cheerComeback: (mention, gap) => `👋 @${mention} is back after ${gap} away!`,
    streakLost: (mention, count) => `💔 @${mention}, you have lost your streak of ${count} events.`,
    gapWeeks: (n) => `${n} ${n === 1 ? 'week' : 'weeks'}`,
    gapMonths: (n) => `${n} ${n === 1 ? 'month' : 'months'}`,
    helpUsage: () => 'Usage: !help — no arguments.',
    helpMessage: () =>
      `📖 *Count Me In — Commands*\n\n` +
      `*!create "Title" <slots> [date time TZ]*  — Create an event (admin only)\n` +
      `*!join*  — Sign up for the active event\n` +
      `*!waitlist*  — Join the waitlist directly\n` +
      `*!leave [number | name | @member]*  — Withdraw yourself, your guest, or (as admin) anyone\n` +
      `*!status*  — View event status & participants\n` +
      `*!stats*  — Attendance leaderboard for this group\n` +
      `*!result [@gold1 @gold2 @silver1 @silver2]*  — Show or record the last pool's winners (admin to record)\n` +
      `*!medals*  — Medal leaderboard from recorded results\n` +
      `*!invite "Name"*  — Invite a guest by name\n` +
      `*!resize <slots>*  — Update max slots (admin only)\n` +
      `*!rename "New Title"*  — Rename the active event (admin only)\n` +
      `*!reschedule YYYY-MM-DD HH:MM TZ*  — Update event date/time (admin only)\n` +
      `*!repeat [Nd|Nw]*  — Recreate the last event 1 week later, or after the given period (admin only)\n` +
      `*!autorepeat [Nd|Nw|off]*  — Recreate the event automatically when its time comes (admin to change)\n` +
      `*!autogroup [Xh|off] [size]*  — Close sign-ups and draw teams of that size that long before each event (admin to change)\n` +
      `*!reminders on|off*  — Toggle daily reminders (admin only)\n` +
      `*!conclude*  — Mark the active event as finished (admin only)\n` +
      `*!cancel*  — Cancel the active event (admin only)\n` +
      `*!lang en|es*  — Change bot language (admin only)\n` +
      `*!groups [size]*  — Randomly assign participants into groups; default is the chat's size from !autogroup (admin only)\n` +
      `*!help*  — Show this message\n\n` +
      `You can also write *! join* with a space, *@mention me* instead of the *!*, or reply to any of my messages with just the command.`,
  },
  es: {
    adminOnly: () => 'Solo los administradores del grupo pueden hacer esto.',
    langChanged: (lang) => `🌐 Idioma cambiado a *${lang === 'en' ? 'Inglés' : 'Español'}*.`,
    langUsage: () => 'Uso: !idioma en|es',
    langInvalid: () => 'Idiomas disponibles: en, es',
    createUsage: () => 'Uso: !crear "Título del Evento" <plazas> [YYYY-MM-DD HH:MM Zona]',
    eventCreated: (title, slots) => `✅ Evento "${title}" creado!\nPlazas: ${slots}`,
    eventScheduled: (title, slots, dateStr) => `✅ Evento "${title}" creado!\nPlazas: ${slots}\n📅 ${dateStr}`,
    activeEventExists: () => 'Ya hay un evento activo en este grupo.',
    eventInPast: () => '⚠️ Esa fecha y hora ya han pasado. Elige una fecha futura para el evento.',
    unexpectedArgs: (extra, usage) => `⚠️ No he entendido "${extra}", así que no he hecho nada.\n${usage}`,
    unknownCommand: (typed, suggestion) => `❓ "${typed}" no es un comando. ¿Querías decir ${suggestion}?`,
    buttonJoin: () => '✅ Me apunto',
    buttonJoinWaitlist: () => '⏳ Lista de espera',
    buttonConfirm: () => '✅ Confirmar plaza',
    buttonDecline: () => '❌ Rechazar',
    buttonStale: () => 'Ese botón es de un evento anterior. Usa !estado para ver el actual.',
    buttonNotYours: () => 'Esa plaza se ha ofrecido a otra persona. Usa !unirse para apuntarte o !salir para borrarte.',
    buttonMenu: () => '⚙️ Mis opciones',
    buttonLeave: () => '🚪 Salir',
    buttonStatus: () => '📊 Estado del evento',
    buttonHelp: () => '📖 Ver comandos',
    hintJoin: () => 'Usa !unirse para apuntarte.',
    hintAnswerOffer: () => 'Responde con !unirse para confirmar o !salir para rechazar.',
    helpInGroup: () => 'Estos comandos se usan en el grupo.',
    menuJoined: () => '✅ Estás apuntado.',
    menuWaitlisted: () => '⏳ Estás en la lista de espera.',
    menuPending: () => '🔔 Tienes una plaza pendiente de respuesta.',
    menuNotSignedUp: () => '❌ No estás apuntado.',
    menuGroup: (name) => `👥 Grupo: ${name}`,
    menuStale: () => 'Ese botón es de un evento anterior. Usa !estado en el grupo para ver el actual.',
    menuCommands: () => 'En el grupo también puedes usar !estado, !salir y !ayuda.',
    menuNotSent: () => 'No he podido escribirte por privado. Usa !unirse o !salir aquí.',
    joinUsage: () => 'Uso: !unirse — sin argumentos. Para apuntar a otra persona: !invitar "Nombre" o !invitar @miembro',
    waitlistUsage: () => 'Uso: !espera — sin argumentos.',
    noActiveEvent: () => 'No hay ningún evento activo en este grupo.',
    alreadyJoined: () => 'Ya estás apuntado/a.',
    alreadyWaitlisted: () => 'Ya estás en la lista de espera.',
    joined: (mention, title) => `✅ @${mention}, te has unido a "${title}".`,
    joinedWaitlist: (mention, title) => `⏳ @${mention}, has sido añadido/a a la lista de espera de "${title}".`,
    confirmedSpot: (mention, title) => `✅ @${mention}, has confirmado tu plaza en "${title}"!`,
    eventFullNoWaitlist: () => 'Lo sentimos, el evento está lleno y la lista de espera está desactivada.',
    registrationsClosed: () => 'Las inscripciones para este evento están cerradas.',
    leaveUsage: () => 'Uso: !salir  |  !salir <número>  |  !salir "Nombre"  |  !salir @miembro',
    notSignedUp: () => 'No estás apuntado/a a este evento.',
    leaveLockedNoWaitlist: () => 'No puedes salir porque no hay nadie en la lista de espera que pueda ocupar tu plaza.',
    withdrawn: (mention, title) => `❌ @${mention}, te has retirado de "${title}".`,
    guestWithdrawn: (guestName, title, inviterName) => `❌ ${guestName} (invitante: ${inviterName}) ha sido retirado/a de "${title}".`,
    notAuthorizedToLeave: () => 'Solo puedes retirarte a ti mismo o a tus propios invitados.',
    leaveIndexInvalid: () => 'Número inválido. Por favor revisa el !estado actual.',
    leaveNameNotFound: (name) => `No hay nadie apuntado con el nombre "${name}". Por favor revisa el !estado actual.`,
    leaveNameAmbiguous: (name, options) =>
      `"${name}" coincide con más de una persona: ${options}. Usa mejor el número del !estado, p. ej. !salir 3.`,
    cancelUsage: () => 'Uso: !cancelar — sin argumentos.',
    concludeUsage: () => 'Uso: !concluir — sin argumentos.',
    noActiveEventCancel: () => 'No hay ningún evento activo que cancelar.',
    noActiveEventConclude: () => 'No hay ningún evento activo que concluir.',
    concludeBeforeEventTime: () => 'Este evento aún no ha ocurrido, así que no se puede concluir. Se cerrará solo a su hora programada. Usa !cancelar para anularlo, o !reprogramar para moverlo.',
    eventCancelled: (title) => `🛑 El evento "${title}" ha sido cancelado.`,
    eventConcluded: (title) => `🎉 El evento "${title}" ha concluido. ¡Gracias por participar!`,
    resizeUsage: () => 'Uso: !resize <nuevas_plazas>',
    resizeInvalidSlots: () => 'Las plazas deben ser un número positivo.',
    eventResized: (title, slots) => `✅ El evento "${title}" ha sido actualizado a ${slots} plaza(s).`,
    renameUsage: () => 'Uso: !renombrar "Nuevo Título"',
    eventRenamed: (oldTitle, newTitle) => `✅ Evento renombrado de "${oldTitle}" a "${newTitle}".`,
    statusUsage: () => 'Uso: !estado — sin argumentos.',
    statsUsage: () => 'Uso: !estadisticas — sin argumentos.',
    statsEmpty: () => 'Aún no hay eventos finalizados con fecha. Las estadísticas cuentan los eventos programados cuando terminan.',
    statsHeader: (total) => `📊 *Asistencia* — ${total} ${total === 1 ? 'evento finalizado' : 'eventos finalizados'}`,
    statsRow: (marker, name, attended, total, streak) => `${marker} ${name} — ${attended}/${total}${streak >= 2 ? ` · 🔥 ${streak}` : ''}`,
    statsYou: (rank, attended, total, streak) => `👤 Tú: #${rank} — ${attended}/${total}${streak >= 2 ? ` · 🔥 ${streak}` : ''}`,
    resultUsage: () => 'Uso: !resultado @oro1 @oro2 @plata1 @plata2 — primero la pareja que ganó la pista de arriba, luego la que perdió. También vale escribir los nombres (entre comillas si llevan espacios). Sin nombres muestra el último resultado.',
    resultNoEvent: () => 'Aún no hay ningún evento finalizado. El resultado se anota cuando el evento ha terminado.',
    resultNone: (title) => `Aún no hay resultado para "${title}". Administradores: !resultado @oro1 @oro2 @plata1 @plata2`,
    resultPodium: (title, date, gold, silver) => `🏆 *${title}*${date ? ` — ${date}` : ''}\n🥇 ${gold}\n🥈 ${silver}`,
    resultNeedsFour: () => 'Un resultado necesita exactamente cuatro jugadores: la pareja ganadora y luego la subcampeona. Uso: !resultado @oro1 @oro2 @plata1 @plata2',
    resultNotFound: (name, title) => `"${name}" no jugó en "${title}". Usa un nombre de ese evento o menciónalo con @. No se ha anotado nada.`,
    resultAmbiguous: (name, options) => `"${name}" coincide con más de un jugador: ${options}. Usa un nombre más completo o menciónalo con @. No se ha anotado nada.`,
    resultDuplicate: (name) => `${name} aparece dos veces. Un resultado necesita cuatro jugadores distintos. No se ha anotado nada.`,
    resultMentionMismatch: () => 'Algún @nombre del mensaje no es una mención real, así que el orden de los jugadores podría salir mal. Elige a cada persona de la lista de @ o escribe su nombre sin @. No se ha anotado nada.',
    medalsUsage: () => 'Uso: !medallero — sin argumentos.',
    medalsEmpty: () => 'Aún no hay resultados anotados. Los administradores anotan uno con !resultado después de jugar.',
    medalsHeader: (pools) => `🏆 *Medallero* — ${pools} ${pools === 1 ? 'torneo' : 'torneos'}`,
    medalsRow: (marker, name, medals) => `${marker} ${name} — ${medals}`,
    medalsYou: (rank, medals) => `👤 Tú: #${rank} — ${medals}`,
    noActiveEventStatus: () => 'No hay ningún evento activo.',
    statusHeader: (title) => `📊 *${title}*`,
    statusSlots: (joined, total) => `Plazas: ${joined}/${total}`,
    statusParticipants: () => '✅ *Participantes:*',
    statusPendingTag: () => '(Pendiente)',
    statusWaitlist: () => '⏳ *Lista de espera:*',
    statusEventDate: (dateStr) => `📅 ${dateStr}`,
    statusCountdown: (countdown) => `⏱ En ${countdown}`,
    statusCountdownSoon: () => `⏱ ¡Empieza pronto!`,
    slotOpened: (mention, title) => `🔊 ¡Atención @${mention}! Se ha liberado una plaza en "${title}".`,
    promotionExpired: (mention, title) => `⏰ @${mention} no confirmó su plaza en "${title}" a tiempo, así que se ha liberado.`,
    promotionExpiredNext: (mention, title, nextMention) => `⏰ @${mention} no confirmó su plaza en "${title}" a tiempo, así que pasa a @${nextMention}.`,
    inviteUsage: () => 'Uso: !invitar "Nombre del Invitado"',
    guestJoined: (guestName, inviterName, title) => `✅ ${guestName} (invitado/a por ${inviterName}) se ha unido a "${title}".`,
    guestJoinedWaitlist: (guestName, inviterName, title) => `⏳ ${guestName} (invitado/a por ${inviterName}) ha sido añadido/a a la lista de espera de "${title}".`,
    statusGuest: (guestName, inviterName) => `${guestName} (invitado/a de ${inviterName})`,
    groupsUsage: () => 'Uso: !grupos [tamaño]',
    groupsHeader: (size) => `Grupos Aleatorios (de ${size}):`,
    groupLabel: (index) => `Grupo ${index}:`,
    groupsNotEnough: () => 'Se necesitan al menos 2 participantes para formar grupos.',
    groupsInvalidSize: () => 'El tamaño del grupo debe ser un número de 2 o mayor. Uso: !grupos [tamaño]',
    closedForGroups: (title) => `🔒 Las inscripciones para "${title}" están cerradas. Aquí están los grupos:`,
    repeatUsage: () => 'Uso: !repetir [Nd|Nw] — p. ej. !repetir, !repetir 2w, !repetir 3d (por defecto 1w)',
    noEventToRepeat: () => 'No hay ningún evento programado anterior que repetir en este grupo.',
    rescheduleUsage: () => 'Uso: !reprogramar YYYY-MM-DD HH:MM Zona',
    eventRescheduled: (dateStr) => `📅 Evento reprogramado para ${dateStr}.`,
    autoRepeatUsage: () => 'Uso: !autorepetir [Nd|Nw|off] — p. ej. !autorepetir 1w, !autorepetir off',
    autoRepeatOn: (period) => `🔁 Repetición automática activada: al llegar la hora de un evento se crea el siguiente ${period} después. Cancelar un evento detiene la serie.`,
    autoRepeatOff: () => '🔁 Repetición automática desactivada.',
    autoRepeatStatus: (period) => period === null
      ? '🔁 La repetición automática está desactivada. Los admins pueden activarla con !autorepetir 1w.'
      : `🔁 Repetición automática activada: cada ${period}. Los admins pueden cambiarla con !autorepetir [Nd|Nw|off].`,
    eventAutoRepeated: (title, slots, dateStr, period) => `🔁 Repetición automática (cada ${period}): ¡ya está listo el próximo "${title}"!\nPlazas: ${slots}\n📅 ${dateStr}`,
    autoGroupUsage: () => 'Uso: !autogrupos [Xh|XhYm] [tamaño] o !autogrupos off — p. ej. !autogrupos 1h, !autogrupos 90m 4, !autogrupos off. El tamaño es 2 o más.',
    autoGroupOn: (offset, size) => `👥 Grupos automáticos activados: ${offset} antes de que empiece un evento se cierran las inscripciones y se sortean equipos de ${size}.`,
    autoGroupOff: () => '👥 Grupos automáticos desactivados.',
    autoGroupStatus: (offset, size) => offset === null
      ? `👥 Los grupos automáticos están desactivados (equipos de ${size}). Los admins pueden activarlos con !autogrupos 1h.`
      : `👥 Grupos automáticos activados: ${offset} antes de que empiece un evento, equipos de ${size}. Los admins pueden cambiarlo con !autogrupos [Xh|XhYm] [tamaño] o !autogrupos off.`,
    remindersUsage: () => 'Uso: !recordatorios on|off',
    remindersOn: () => '🔔 Recordatorios diarios activados.',
    remindersOff: () => '🔕 Recordatorios diarios desactivados.',
    reminderMessage: (title, available, total, countdown) =>
      `🔔 *Recordatorio: "${title}"*\nPlazas disponibles: ${available}/${total}\n⏱ ¡Faltan ${countdown}!`,
    bulkPromoted: (names, title) => `🎉 Las siguientes personas han sido promovidas automáticamente a "${title}": ${names}`,
    cheerFirstTime: (mention) => `🎉 ¡Tenemos nueva incorporación! ¡Bienvenido/a @${mention}!`,
    cheerStreak: (mention, count) => `🔥 ¡@${mention} se ha unido ${count} veces seguidas, está en racha!`,
    cheerComeback: (mention, gap) => `👋 ¡Ha vuelto @${mention} tras ${gap} fuera!`,
    streakLost: (mention, count) => `💔 @${mention}, has perdido tu racha de ${count} eventos.`,
    gapWeeks: (n) => `${n} ${n === 1 ? 'semana' : 'semanas'}`,
    gapMonths: (n) => `${n} ${n === 1 ? 'mes' : 'meses'}`,
    helpUsage: () => 'Uso: !ayuda — sin argumentos.',
    helpMessage: () =>
      `📖 *Count Me In — Comandos*\n\n` +
      `*!crear "Título" <plazas> [fecha hora TZ]*  — Crear un evento (solo admins)\n` +
      `*!unirse*  — Apuntarse al evento activo\n` +
      `*!espera*  — Unirse a la lista de espera\n` +
      `*!salir [número | nombre | @miembro]*  — Retirarte tú, a tus invitados o (como admin) a cualquiera\n` +
      `*!estado*  — Ver estado y participantes\n` +
      `*!estadisticas*  — Clasificación de asistencia del grupo\n` +
      `*!resultado [@oro1 @oro2 @plata1 @plata2]*  — Ver o anotar los ganadores del último torneo (administradores para anotar)\n` +
      `*!medallero*  — Clasificación de medallas de los resultados anotados\n` +
      `*!invitar "Nombre"*  — Invitar a un externo por nombre\n` +
      `*!plazas <plazas>*  — Actualizar plazas máximas (solo admins)\n` +
      `*!renombrar "Nuevo Título"*  — Renombrar el evento activo (solo admins)\n` +
      `*!reprogramar YYYY-MM-DD HH:MM TZ*  — Actualizar fecha/hora (solo admins)\n` +
      `*!repetir [Nd|Nw]*  — Recrear el último evento 1 semana después, o tras el periodo indicado (solo admins)\n` +
      `*!autorepetir [Nd|Nw|off]*  — Recrear el evento automáticamente al llegar su hora (cambiarlo: solo admins)\n` +
      `*!autogrupos [Xh|off] [tamaño]*  — Cerrar inscripciones y sortear equipos de ese tamaño con esa antelación en cada evento (admin para cambiar)\n` +
      `*!recordatorios on|off*  — Activar/desactivar recordatorios diarios (solo admins)\n` +
      `*!concluir*  — Marcar el evento activo como finalizado (solo admins)\n` +
      `*!cancelar*  — Cancelar el evento activo (solo admins)\n` +
      `*!idioma en|es*  — Cambiar idioma del bot (solo admins)\n` +
      `*!grupos [tamaño]*  — Asignar participantes en grupos aleatorios; por defecto el tamaño del chat de !autogrupos (solo admins)\n` +
      `*!ayuda*  — Mostrar este mensaje\n\n` +
      `También puedes escribir *! unirse* con espacio, *@mencionarme* en lugar del *!*, o responder a cualquiera de mis mensajes solo con el comando.`,
  },
};

/**
 * Renders a template chosen at runtime, such as a service result's key and
 * params. The static pairing of key and argument types that `t` enforces is
 * not knowable here, so this is the one place that gives it up.
 */
export function renderMessage(locale: Locale, key: keyof MessageTemplates, params: readonly unknown[] = []): string {
  const fn = messages[locale][key] as (...a: unknown[]) => string;
  return fn(...params);
}

export function t<K extends keyof MessageTemplates>(
  locale: Locale,
  key: K,
  ...args: Parameters<MessageTemplates[K]>
): string {
  const fn = messages[locale][key] as (...a: any[]) => string;
  return fn(...args);
}
