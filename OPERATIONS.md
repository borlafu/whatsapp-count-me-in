# Operations

Runbook for deploying and maintaining the bot. For installation and day-to-day usage see the
[README](README.md).

## Node version pin

`.nvmrc` pins an exact patch rather than the bare major, because an unpinned `nvm install` during a
deploy would roll production onto whichever 26.x shipped that week. Node 26 is Active LTS
("Lithium") since 2026-10-28. Dependabot ignores Node minor/patch bumps, so bump the pin by hand,
together with both `FROM node:` lines in the `Dockerfile` (CI checks they match).

## Native via PM2

1. Build the app (`pnpm run build`).
2. Install PM2 globally, at the version the deploy workflow pins in `PM2_VERSION`
   (`.github/workflows/deploy.yml`):

   ```bash
   npm install -g pm2@<PM2_VERSION from deploy.yml>
   ```

3. Optional: create `.env` next to `ecosystem.config.cjs` so alerts survive deploys (it is
   gitignored, so `git reset --hard` during deployment leaves it untouched).
4. Start under PM2 (memory is capped by `max_memory_restart` in `ecosystem.config.cjs`):

   ```bash
   pm2 start ecosystem.config.cjs
   ```

5. Follow the logs to scan the QR code or read the pairing code:

   ```bash
   pm2 logs whatsapp-count-me-in
   ```

### After a Node version bump (any `.nvmrc` change)

PM2 needs extra steps, because nvm installs each exact version into its own prefix:

1. Reinstall the global binary (`npm install -g pm2@<PM2_VERSION from deploy.yml>`).
2. Respawn the daemon on the new runtime (`pm2 update`, then `pm2 save`).
3. Re-register the app. `script: 'node'` is resolved to an absolute path when the app is first
   registered, and neither `pm2 reload` nor `pm2 update` changes it, so the bot would keep running
   on the old Node.
4. Regenerate the boot unit (`pm2 startup`), since it hardcodes the path of the Node binary that
   created it.

The deploy workflow does 1-3 on its own (it re-registers the app when its binary differs from the
active Node). It can only do 4 where passwordless sudo is available, so when that is missing it
logs an `ACTION REQUIRED` line instead of failing: check the deploy log and re-run `pm2 startup` by
hand, otherwise the next reboot starts PM2 from the old Node path.

## Before upgrading anything that touches the WhatsApp session

Back up the `.auth_info_baileys/` folder first (it holds the linked device's keys). Restoring it
together with the previous image is the reliable rollback.

### Backups

The bot writes a daily copy of `events.db` and `auth.db` to `backups/` (see `BACKUP_KEEP` and
`BACKUP_DIR` in the README). To restore, stop the bot, put the chosen file back as `events.db` or
`.auth_info_baileys/auth.db` (delete any `-wal` and `-shm` files next to it first), and start the
bot. Take your own copy before upgrades that touch the session, as above.

### Off-server copy

A cron job can send the newest `events.db` backup to the Telegram alerts chat every day, encrypted
with [age](https://github.com/FiloSottile/age). The WhatsApp session is not sent: after losing the
machine, link the device again.

1. On your own computer, install age (`brew install age`) and create a key pair:

   ```bash
   age-keygen -o count-me-in-backup.key
   ```

   Keep the file in a password manager too. **Without it the copies cannot be read.** It must never
   be copied to the server.
2. On the server, install age (`sudo apt install age`, or your distribution's package) and add the
   public key printed by `age-keygen` to `.env`:

   ```bash
   BACKUP_AGE_RECIPIENT=age1...
   ```

3. Run it once from the bot's folder and check that the file reaches Telegram:

   ```bash
   node --env-file-if-exists=.env dist/offsite.js
   ```

4. Schedule it with `crontab -e`, adjusting the folder if needed. It loads nvm first, so it follows
   the Node version in `.nvmrc`:

   ```cron
   0 4 * * * cd $HOME/whatsapp-count-me-in && . $HOME/.nvm/nvm.sh && nvm use >/dev/null && node --env-file-if-exists=.env dist/offsite.js >> logs/offsite-backup.log 2>&1
   ```

A failed run sends an alert to the same chat. A machine that is down sends nothing, so a day without
a file is also a warning. Files stay in the chat until you delete them.

**Restoring:** download the newest `.age` file from Telegram, then check it on your computer:

```bash
age -d -i count-me-in-backup.key -o events.db events-<timestamp>.db.age
sqlite3 events.db "PRAGMA integrity_check"
```

It should answer `ok`. Copy `events.db` to the server and restore it as described above. Try this
once right after setting it up.

### Auth storage (`auth.db`)

The session lives in `.auth_info_baileys/auth.db` (SQLite, WAL mode). The bot no longer reads the
folder of JSON files that older releases used (`creds.json` and friends). If it finds a `creds.json`
next to `auth.db` it logs a warning and ignores it.

**Upgrading an install that still has the JSON files:** run it once on the release that migrates
them (commit `6e5ce81`, PR #159). That start copies the session into `auth.db`, verifies it, and
moves the old files to `.auth_info_baileys/legacy-multifile/`. Then upgrade to the current release.
Skipping that step does not damage anything, but the bot starts a new pairing session and asks you
to link the device again. Do not move files back out of `legacy-multifile/`: the session advances in
`auth.db`, so a stale copy can break decryption. The folder is safe to delete once the bot has run
stably for a while.

## Buttons

`BUTTON_CHATS` turns on tap buttons per group. WhatsApp has no official support for buttons sent
this way: it can stop showing them at any time, and an app that hides the buttons may hide the whole
message, participant list included. Typed commands always work.

### Turning them on

1. Create an event in the group, then list the latest group ids from the bot's folder:

   ```bash
   node -e "console.table(require('better-sqlite3')('events.db',{readonly:true}).prepare('SELECT chat_id,title FROM events ORDER BY id DESC LIMIT 10').all())"
   ```

2. Set `BUTTON_CHATS` in the server's `.env` and run `pm2 reload ecosystem.config.cjs`. Keep it out
   of the shell environment, which takes priority over `.env`.
3. Start with a test group that has an Android phone, an iPhone and WhatsApp Web. Check on each one
   that the board and its button show, that a tap signs up the right person, that a full event
   offers the waitlist, and that only the person offered a spot can answer it.
4. Add one real group for a week before setting `*`.

Every tap logs a `Button tapped:` line, which shows how much the buttons are used.

### Rolling back

1. **Buttons or messages do not show:** remove the group from `BUTTON_CHATS` and reload. Messages go
   back to plain text, and buttons already in the chat keep working.
2. **The button code misbehaves:** do step 1, then revert the change that added it. There is no
   database migration to undo.
3. **The session misbehaves after the Baileys 7.3.0 upgrade:** do steps 1 and 2 first, because
   buttons need 7.3.0, then revert the upgrade. Keep the current `auth.db`: restore a backup only if
   the session does not open, since its keys advance with use and an old copy can break decryption.
