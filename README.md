# WhatsApp Count Me In

![CI](https://github.com/borlafu/whatsapp-count-me-in/actions/workflows/ci.yml/badge.svg)
![Docker Build and Publish](https://github.com/borlafu/whatsapp-count-me-in/actions/workflows/docker-publish.yml/badge.svg)
[![Docker Hub](https://img.shields.io/docker/pulls/borlafu/whatsapp-count-me-in)](https://hub.docker.com/r/borlafu/whatsapp-count-me-in)
![Docker image size](https://img.shields.io/docker/image-size/borlafu/whatsapp-count-me-in/latest)
![Node.js 26+](https://img.shields.io/badge/node-%E2%89%A526-339933)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Event sign-ups for WhatsApp groups, without the chaos.** Admins create an event, members reply
`!join`, the overflow lands on a waitlist, and the bot promotes people when spots open up. No
Chromium, no cloud service: one small Node process and a SQLite file.

[Website](https://borlafu.github.io/whatsapp-count-me-in/) ·
[Sitio en español](https://borlafu.github.io/whatsapp-count-me-in/es/) ·
[Docker Hub](https://hub.docker.com/r/borlafu/whatsapp-count-me-in)

```text
Ana:  !create "Friday Soccer" 10 2027-01-15 19:00 Europe/Madrid
Bot:  ✅ Event "Friday Soccer" created!
      Slots: 10
      📅 Friday 15 January · 19:00
      Use !join to sign up.

Carlos: !join
Bot:    📊 *Friday Soccer*
        Slots: 1/10
        📅 Friday 15 January · 19:00
        ⏱ In 4d 9h

        ✅ *Participants:*
        1. Carlos
Bot:    🎉 We have a new arrival! Welcome, @Carlos!

María:  !invite "Alex"
Bot:    📊 *Friday Soccer*
        Slots: 2/10
        …
        ✅ *Participants:*
        1. Carlos
        2. Alex (María's guest)

Bot (an hour before kick-off):
        🔒 Registrations for "Friday Soccer" are now closed. Here are the groups:

        Group 1:
        - Carlos
        - Alex (María's guest)
        …
```

## Contents

- [Features](#features)
- [Commands](#commands)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Connection recovery](#connection-recovery)
- [Deployment](#deployment)
- [Development](#development)

## Features

**Sign-ups**

- **Waitlist**: when an event is full, everyone else is added to the waitlist.
- **Automatic promotion**: when someone leaves, the first person on the waitlist is notified to confirm their spot. If they do not answer within 8 hours, the spot passes to the next person.
- **Smart resize**: when an event is upsized with `!resize`, participants who were waitlisted only because the event was full (via `!join`) are promoted in FIFO order. People who chose `!waitlist` explicitly are not auto-promoted.
- **Guests**: `!invite "Name"` signs up someone outside the group; `!invite @member` signs up members you mention, using their WhatsApp name. If the bot has not learned a member's name yet, `!status` @mentions them, so WhatsApp shows the name (and notifies them) until it has.
- **Indexed removal**: remove a participant or guest by the number shown in `!status`, by name (accents and case ignored) or by @mention.
- **Admin-gated**: only group admins create and manage events. One active event per group at a time.

**Scheduling**

- **Date, time and timezone** with a live countdown in `!status`; the bot refuses dates in the past.
- **Auto-close and groups**: close registrations and post balanced random teams a set time before every event of the chat (`!autogroup 1h`, or `!autogroup 1h 3` for teams of 3). One team size per chat, shared with `!groups`.
- **Auto-conclude**: a timed event concludes itself when its time is reached.
- **Recurring events**: `!repeat` recreates the last event a week later (or `2w`, `3d`, …), keeping its wall-clock time across daylight-saving changes. `!autorepeat 1w` does it on its own: when a timed event reaches its start time and concludes itself, the next one is created and announced in the group.
- **Daily reminders** at 09:00 UTC, with the free spots, time left and sign-up list, for upcoming timed events (toggle with `!reminders`). On a few festive dates (New Year, Three Kings, Valentine's, Halloween, Christmas and others) it ends with a themed line.

**Friendly bot**

- **Participation cheers**: a welcome for first-timers, streak milestones (3, 5, then every 10th event), a "welcome back" after a long absence, and a heads-up when someone with a streak withdraws. Cancelled events never count towards anyone's history.
- **Attendance leaderboard**: `!stats` ranks the group's most regular members by finished events attended, with current streaks, and shows you your own place if you are outside the top five.
- **Pool results and medals**: after a padel pool, an admin records the two couples that finished on the top court with `!result @a @b @c @d`: the first couple gets gold, the second silver. `!medals` ranks the group by golds, then silvers, and `!stats` rows show each person's medal count.
- **Forgiving commands**: a command never runs with arguments it does not understand, a near-miss like `!salirr` gets a "did you mean" reply, and ordinary `!` chatter stays ignored.
- **English and Spanish**, switchable per group, with Spanish command aliases (`!crear`, `!unirse`, `!salir`, …).

**Operations**

- **Low profile**: designed for a 1 GB machine and, in production, under 130 MB of RAM; the Docker image is about 90 MB.
- **Backups and health**: a daily SQLite backup of the events and the WhatsApp session (the newest 7 are kept), a Docker healthcheck, and a clean shutdown on `docker stop`.
- **Self-healing connection**: transient drops reconnect with exponential backoff. When the session is unusable (logged out, replaced by another WhatsApp Web session, corrupted credentials) the bot resets its credentials and starts a new pairing session on its own.
- **Re-link alerts**: the pairing code and QR code go to Telegram, plus an alert when the bot has been offline for more than five minutes and another when it recovers. On Telegram the code comes with a one-tap copy button, and rotating codes update a single message.

## Commands

Everything works in English or Spanish. `Admin` means group admins only.

| Command | What it does |
| --- | --- |
| `!create "Title" Slots [YYYY-MM-DD HH:MM Timezone]` | **Admin.** Create an event. Standard (`"`) and smart (`“ ”`) quotes both work. The timezone is the organizer's (e.g. `Europe/Madrid`). |
| `!reschedule YYYY-MM-DD HH:MM Timezone` | **Admin.** Change the date/time of the active event. |
| `!repeat [Nd\|Nw]` | **Admin.** Recreate the last event 1 week later, or after the period you give (`!repeat 2w`, `!repeat 3d`). |
| `!autorepeat [Nd\|Nw\|off]` | **Admin to change; anyone can read the setting.** When a timed event ends by itself, create the next one that period later with the same title, slots and time, and announce it (`!autorepeat 1w`, `!autorepeat off`). Periods run from 1 day up to a year. A cancelled event stops the series, and so does a manual `!conclude` that lands before the bot concludes the event itself (at most a minute after the start time); use `!repeat` to restart it. Spanish: `!autorepetir`. |
| `!autogroup [Xh\|off] [size]` | **Admin to change; anyone can read the setting.** For every timed event of the chat, close sign-ups and post balanced random teams that long before it starts: `1h`, `30m`, `1h30m`, … (`!autogroup 1h`, `!autogroup 1h 3`, `!autogroup off`). The optional size (2 or more, default 4) is the chat's team size, also used by `!groups`; it is kept when you turn auto-groups off. It also applies to an event that is already scheduled. Spanish: `!autogrupos`. |
| `!resize <slots>` | **Admin.** Change the maximum slots. If the new limit is lower than the number of participants, the last-joined are moved to the front of the waitlist; if higher, people waitlisted by `!join` are promoted. |
| `!rename "New Title"` | **Admin.** Rename the active event. |
| `!groups [size]` | **Admin.** Draw random groups now. Without a size it uses the chat's team size from `!autogroup` (4 unless set); a size here applies to this draw only. Also `!draw`. |
| `!conclude` | **Admin.** Finish the active event. Timed events conclude by themselves, so this is mainly for events without a date; an event that has not reached its time cannot be concluded. |
| `!cancel` | **Admin.** Call off the active event. A cancelled event never counts towards participation history. |
| `!reminders on\|off` | **Admin.** Daily 09:00 UTC reminders for the active timed event. |
| `!lang en\|es` | **Admin.** Change the bot's language for the group. |
| `!join` / `!waitlist` | Sign up, or join the waitlist directly. |
| `!invite "Guest Name"` / `!invite @member …` | Sign up a guest, or the members you mention exactly as if they had sent `!join`. Any member can do this. |
| `!leave [index \| name \| @member]` | Withdraw. With no argument it withdraws you; otherwise whoever you name (a `!status` number, a name, an @mention). You can remove yourself and your own guests; admins can remove anyone. A name matching more than one person is refused so nothing is removed by accident. |
| `!status` | List participants and the waitlist, with a countdown for scheduled events. |
| `!stats` | Attendance leaderboard for the group: top five by finished events attended, with current streaks, plus your own place. Only scheduled events that have finished count. Rows show medal counts from `!result` (`· 2🥇 1🥈`). Also `!ranking` and `!leaderboard`; Spanish: `!estadisticas`, `!clasificacion`. |
| `!result [@gold1 @gold2 @silver1 @silver2]` | **Admin to record; anyone can read.** Record the last finished event's pool result: the couple that won the top court first (gold), then the couple that lost it (silver). Use @mentions or typed names of people who held a spot (quote a name with spaces; guests work by name). Sending it again replaces the result. With no names it shows the last result. Also `!results`; Spanish: `!resultado`, `!resultados`. |
| `!medals` | Medal leaderboard for the group: top five by golds, then silvers, plus your own place. Guests are left out. Spanish: `!medallas`, `!medallero`. |
| `!help` | Show the command list. |

**Spanish aliases**: `!crear`, `!unirse` (`!unirme`, `!apuntame`, `!entrar`, …), `!espera`, `!salir`
(`!fuera`, `!quitar`), `!estado`, `!estadisticas`, `!resultado`, `!medallero`, `!cancelar`, `!concluir`, `!plazas`, `!renombrar`, `!idioma`,
`!invitar`, `!grupos` (`!sorteo`), `!reprogramar`, `!repetir`, `!autorepetir`, `!recordatorios`, `!ayuda`. English
shortcuts such as `!in`, `!out` and `!info` work too.

### Writing a command

Three forms work, so the `!` is not the only way in:

- `!join`, or `! join` with a space after the `!`.
- @mention the bot and drop the `!`: `@Count Me In join`.
- Reply to any of the bot's own messages with just the command: `leave 3`.

The bot also adds buttons: sign up (or join the waitlist once
full) on announcements, reminders and the `!status` board, and confirm or decline on a freed spot.
*My options* sits next to sign-up and makes the bot message whoever taps it in private, with the buttons
that fit them: sign up, leave, or confirm and decline. What they do there is announced in the group.
The same private menu shows the event status and the command list, answered in private.
Messages with buttons do not name the `!` commands; they do when they have to go out as plain text.
Only the person a spot was offered to can answer it, and a button from an earlier event does
nothing. The group itself has no button to withdraw, so a stray tap never costs anyone their place.

A command never runs with arguments it does not understand. `!leave Juanlu` removes Juanlu;
`!join Juanlu` warns and shows the usage instead of signing up the sender. A mistyped command close
to a real one (`!salirr`) gets a "did you mean" reply; anything further off is ignored, so ordinary
`!` chatter stays quiet.

## Quick start

Requires Docker, or Node.js 26+ and pnpm (see [Development](#development)).

1. Create a persistent folder for the WhatsApp session and a database file:

   ```bash
   mkdir .auth_info_baileys
   touch events.db
   ```

2. Run the container, mounting both:

   ```bash
   docker run -it --rm \
     --env-file .env \
     -v $(pwd)/.auth_info_baileys:/app/.auth_info_baileys:z \
     -v $(pwd)/events.db:/app/events.db:z \
     borlafu/whatsapp-count-me-in
   ```

   Add `-v $(pwd)/backups:/app/backups:z` to keep the daily backups outside the container.
   Drop `--env-file .env` if you don't want alerts. The auth folder must be a mounted volume, or
   the session (and self-healing) will not survive a container restart.

3. Link the bot: scan the QR code shown in the terminal (WhatsApp → Settings → Linked devices →
   Link a device), or set `WA_PHONE_NUMBER` and type the 8-character pairing code instead.
4. Add the linked number to a group, make yourself admin, and send `!help`.

The session is stored in `.auth_info_baileys/auth.db` (SQLite). Treat that folder like a password, and mount the folder rather than the single file (the database uses WAL sidecar files).

## Configuration

All configuration is optional and read from the environment. Copy `.env.example` to `.env` and
fill in what you need; `pnpm start` and the PM2 setup both load `.env` automatically.

| Variable | Purpose |
| --- | --- |
| `WA_PHONE_NUMBER` | Your number in international format, digits only (e.g. `34600111222`). Enables 8-character pairing codes as an alternative to scanning a QR. |
| `PROMOTION_TIMEOUT_HOURS` | Hours a freed spot waits for the person it was offered to before moving to the next on the waitlist. Default `8`; `0` keeps the spot until they answer. |
| `BACKUP_KEEP` | Daily backups kept of each database (`events.db` and the WhatsApp session). Default `7`; `0` turns backups off. |
| `BACKUP_DIR` | Where backups are written. Default `backups/`. |
| `HEARTBEAT_FILE` | Heartbeat file the Docker healthcheck reads. Default: a file in the system temp folder. |
| `NOTIFY_TELEGRAM_BOT_TOKEN` / `NOTIFY_TELEGRAM_CHAT_ID` | Sends alerts (and the QR image) through a Telegram bot. |

A partially configured Telegram channel is rejected at startup so alerts never fail silently.
Email alerts were removed; leftover `NOTIFY_SMTP_*` / `NOTIFY_EMAIL_*` settings are ignored with a
warning. Every alert is also written to the process log, so with no channel
configured you still get the instructions there, which is fine for local development.

The QR code is rendered in the terminal only when it is the sole way in: no remote channel, no
`WA_PHONE_NUMBER`, or no pairing code for the current connection. With Telegram plus a
phone number configured, the log carries the pairing code and the QR image stays off disk.

Each pairing code also pushes a notification to your phone, and WhatsApp refuses codes
(`rate-overlimit`) after a handful in a row. So while the bot is unlinked, the first code is
immediate and later ones wait 5, 10, 20 and 40 minutes, then once an hour; after a
`rate-overlimit` the bot stops asking for an hour. In between, the alert carries the QR code and
says when the next code is due.
A code stops working when its connection closes, so the alert is rewritten at that moment to say
it expired. Times in the alert are Prague time.

> **Security:** a QR code or pairing code grants full control of the linked WhatsApp account.
> Point alerts at a private Telegram chat you control, and keep `.env` out of
> version control.

## Connection recovery

The bot classifies every disconnect and reacts accordingly:

| Situation | Behaviour |
| --- | --- |
| Network blip or server hiccup | Reconnect with exponential backoff (1s → 60s, jittered), retrying indefinitely. |
| Restart requested by WhatsApp | Immediate reconnect, up to five in a row before falling back to the backoff. |
| Offline for more than 5 minutes | One "bot is offline" alert, and a "back online" alert once it recovers. |
| Session replaced by another WhatsApp Web login (`Stream Errored (conflict)`) | Three spaced retries (30s / 60s / 120s), then treated as a lost session. |
| Unexplained stream error | Retried like a network blip, and only treated as a lost session after five in a row. |
| Logged out, forbidden, device mismatch | Empties `.auth_info_baileys` automatically and starts a new pairing session, sending you the pairing code and QR code. |

The process never exits on a connection problem, so the process manager can't restart it into the
same broken session.

## Deployment

The bot runs either in Docker (see [Quick start](#quick-start)) or natively under PM2, which gives
the lowest RAM usage. For production, compile first and start the compiled output:

```bash
pnpm run build
node dist/index.js
```

### Health and backups

- **Healthcheck.** The Docker image reports `healthy` while the bot's heartbeat (refreshed every 30
  seconds) is less than 3 minutes old, so a hung process shows as `unhealthy`. It checks that the
  process is running, not that WhatsApp is connected: connection problems are handled by
  [Connection recovery](#connection-recovery).
- **Backups.** Once a day the bot copies `events.db` and the WhatsApp session (`auth.db`) into
  `backups/`, using SQLite's online backup so the copies are consistent while the bot runs. The
  newest 7 of each are kept (`BACKUP_KEEP`). The session copy contains the account keys, so the
  folder is owner-only: treat it like `.auth_info_baileys`. A backup on the same disk does not
  survive losing the disk, so copy the folder off the machine, and in Docker mount `/app/backups`.

Native PM2 setup, the continuous-deployment workflow and the checklist for bumping Node are in
[OPERATIONS.md](OPERATIONS.md).

## Development

Requires Node.js 26 or newer (`nvm use` reads `.nvmrc`) and pnpm. Node 26 no longer bundles
corepack, so install the pinned pnpm yourself:

```bash
npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@').pop().split('+')[0]")"
```

```bash
pnpm install     # dependencies
pnpm start       # run from source (tsx); scan the QR code in the terminal
pnpm test        # vitest
pnpm run build   # typecheck + compile to dist/
```

Authentication data is stored in `.auth_info_baileys/auth.db` (gitignored). Do not run a second
copy of the bot against the same session: WhatsApp treats it as a replaced login.

## Built with

[Baileys](https://github.com/WhiskeySockets/Baileys) (WhatsApp Web protocol),
[better-sqlite3](https://github.com/WiseLibs/better-sqlite3),
[pm2](https://github.com/Unitech/pm2). MIT licensed.
