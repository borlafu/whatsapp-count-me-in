import qrcode from 'qrcode';
import type { WASocket } from '@whiskeysockets/baileys';
import type { AlertResolution, Notifier } from '../notify/Notifier.js';

/** Baileys rotates the QR every ~20s; don't spam a channel with every rotation. */
const QR_PUSH_INTERVAL_MS = 90_000;
const QR_PNG_SCALE = 8;
const QR_PNG_MARGIN = 2;
const ALERT_SUBJECT = 'WhatsApp re-link required';
/**
 * How long a socket's pairing code and QR stay usable: Baileys shows the first
 * QR for 60s and five more for 20s each, then closes with "QR refs attempts
 * ended". Observed in production as ~160s; not exposed by Baileys.
 */
const PAIRING_WINDOW_MS = 160_000;
/**
 * Every code request pushes a notification to the phone, and WhatsApp answers
 * rate-overlimit after about seven in a row (seen in production). The first code
 * of an outage is immediate; later ones wait 5 min, then 10, 20, 40, and at most
 * an hour. A socket whose first QR comes before the next code is due gets none.
 */
const CODE_BACKOFF_BASE_MS = 5 * 60_000;
const CODE_BACKOFF_MAX_MS = 60 * 60_000;
/** How long to stop asking after WhatsApp answers rate-overlimit. */
const RATE_LIMIT_PAUSE_MS = 60 * 60_000;
const RATE_LIMIT_STATUS = 429;
/** The operator's time zone, used for every time shown in the alert. */
const OPERATOR_TIMEZONE = 'Europe/Prague';
const OPERATOR_TIMEZONE_LABEL = 'Prague time';

/** Why a pairing window ended; decides the closing text of the pushed alert. */
export type PairingOutcome = 'linked' | 'superseded';

const RESOLUTIONS: Record<PairingOutcome, AlertResolution> = {
  linked: {
    subject: 'WhatsApp re-link complete',
    body: 'The bot is linked again. The pairing code and QR code above are no longer valid.',
  },
  superseded: {
    subject: 'WhatsApp re-link instructions superseded',
    body: 'The session was reset again. Ignore the code above; fresh instructions follow in a new alert.',
  },
};

/**
 * Delivers re-link instructions to the operator: a pairing code when a phone
 * number is configured, plus the QR code as a PNG so there is always a way in.
 *
 * The QR string itself is never logged or included in text — it is equivalent
 * to full account access.
 *
 * Every push within one pairing window shares a replace key, so channels that
 * can edit (Telegram) refresh a single message instead of spamming; when the
 * window ends that message is rewritten with the outcome.
 */
export interface PairingOptions {
  /** Whether Telegram will carry the QR image as well. */
  hasRemoteChannels: boolean;
}

export class Pairing {
  private lastPushAt: number | null = null;
  private windowId = 0;
  private pairingCode: string | null = null;
  /** Whether this socket's first QR already decided on a code. */
  private hasConsideredCode = false;
  /** Codes requested since the bot was last linked; drives the back-off. */
  private codesRequested = 0;
  /** No code is requested before this time. Survives a credential reset. */
  private nextCodeAt: number | null = null;
  /** Whether `nextCodeAt` comes from WhatsApp's rate limit rather than the back-off. */
  private isCodePaused = false;
  /** A code the operator has not been shown yet; bypasses the push throttle. */
  private hasUnpushedCode = false;
  /** A code died with its socket and no newer one has replaced it. */
  private hasExpiredCode = false;
  /** When the current socket's code and QR stop working; set on its first QR. */
  private socketExpiresAt: number | null = null;
  /** Why the session was lost, shown to the operator in the re-link alert. */
  private lossReason: string | null = null;

  constructor(
    private notifier: Notifier,
    private phoneNumber: string | undefined,
    private now: () => number = Date.now,
    private options: PairingOptions = { hasRemoteChannels: false },
  ) {}

  /**
   * Ends the current pairing window and starts a new one: forgets the throttle
   * as well as the code, and closes the alert pushed in the old window, if any.
   * `lossReason` is shown in the new window's alert. Resolves to whether an
   * alert had been pushed in the window that just ended.
   */
  async reset(outcome: PairingOutcome, lossReason?: string): Promise<boolean> {
    const pushedKey = this.lastPushAt === null ? null : this.replaceKey();
    this.lastPushAt = null;
    this.windowId += 1;
    this.lossReason = lossReason ?? null;
    this.beginSocketWindow();
    this.hasExpiredCode = false;
    if (outcome === 'linked') {
      this.codesRequested = 0;
      this.nextCodeAt = null;
      this.isCodePaused = false;
    }
    if (pushedKey === null) return false;
    try {
      await this.notifier.resolve?.(pushedKey, RESOLUTIONS[outcome]);
    } catch (err) {
      console.error('Failed to close the re-link alert:', err);
    }
    return true;
  }

  /**
   * Called for every new socket. A pairing code is bound to the socket that
   * issued it, so the old one is dropped and a new one requested when the code
   * back-off allows; the push throttle deliberately survives, since sockets
   * churn while nobody has linked the bot yet.
   */
  beginSocketWindow(): void {
    this.pairingCode = null;
    this.hasUnpushedCode = false;
    this.hasConsideredCode = false;
    this.socketExpiresAt = null;
  }

  /**
   * Called when a socket closes before linking: its code died with it, so the
   * pushed alert is rewritten straight away instead of at the next QR push.
   */
  async expireCode(): Promise<void> {
    if (this.pairingCode === null || this.lastPushAt === null) return;
    this.pairingCode = null;
    this.hasUnpushedCode = false;
    this.hasExpiredCode = true;
    await this.notifier.send({
      subject: ALERT_SUBJECT,
      body: this.buildExpiredBody(),
      replaceKey: this.replaceKey(),
    });
  }

  async handleQr(qr: string, sock: WASocket): Promise<void> {
    // Events are not serialised: the connection can open (and reset the window)
    // while this handler is still awaiting. Anything from a stale window must
    // not be pushed, or an already-invalid code lands in a fresh message.
    const windowId = this.windowId;
    this.socketExpiresAt ??= this.now() + PAIRING_WINDOW_MS;
    await this.requestPairingCodeOnce(sock, windowId);
    if (windowId !== this.windowId) return;
    if (this.shouldPrintQrToTerminal()) await this.printToTerminal(qr);

    if (!this.shouldPush()) return;
    this.lastPushAt = this.now();
    this.hasUnpushedCode = false;

    const png = await this.renderPng(qr);
    if (windowId !== this.windowId) return;
    await this.notifier.send({
      subject: ALERT_SUBJECT,
      body: this.buildBody(),
      replaceKey: this.replaceKey(),
      ...(this.pairingCode ? { copyText: this.pairingCode } : {}),
      ...(png ? { attachment: { filename: 'whatsapp-qr.png', mime: 'image/png', data: png } } : {}),
    });
  }

  /**
   * The raw QR grants full account access, so it stays out of the process log
   * whenever another way in exists: a remote channel carrying the image plus a
   * pairing code in the alert text. Otherwise it is the only credential and
   * must be printed on every rotation.
   */
  private shouldPrintQrToTerminal(): boolean {
    if (!this.options.hasRemoteChannels) return true;
    if (!this.phoneNumber) return true;
    return this.pairingCode === null;
  }

  private replaceKey(): string {
    return `pairing:${this.windowId}`;
  }

  private shouldPush(): boolean {
    if (this.lastPushAt === null || this.hasUnpushedCode) return true;
    return this.now() - this.lastPushAt >= QR_PUSH_INTERVAL_MS;
  }

  private buildBody(): string {
    const steps = this.pairingCode
      ? [
          `Pairing code: ${this.pairingCode}`,
          '',
          'On your phone: WhatsApp > Settings > Linked devices > Link a device >',
          '"Link with phone number instead", then enter the code above.',
          '',
          this.validityLine(),
          'The attached QR code is an alternative if the code has expired.',
        ]
      : [
          'On your phone: WhatsApp > Settings > Linked devices > Link a device,',
          'then scan the attached QR code.',
          ...this.nextCodeLines(),
        ];

    return [
      ...(this.hasExpiredCode && !this.pairingCode ? ['The previous pairing code has expired.', ''] : []),
      ...this.lossLines(),
      'The bot needs to be linked to your WhatsApp account again.',
      '',
      ...steps,
      '',
      'Codes rotate; this alert is refreshed with the latest code and QR until the bot is linked.',
    ].join('\n');
  }

  private buildExpiredBody(): string {
    return [
      'The pairing code has expired, and so has the QR code above.',
      ...this.nextCodeLines(),
      '',
      'This alert is refreshed with a new QR code when the bot reconnects.',
    ].join('\n');
  }

  private lossLines(): string[] {
    return this.lossReason ? [`The WhatsApp session was lost: ${this.lossReason}`, ''] : [];
  }

  private validityLine(): string {
    if (this.socketExpiresAt === null) return '';
    return `Valid until about ${formatOperatorTime(this.socketExpiresAt)} (${OPERATOR_TIMEZONE_LABEL}).\n`;
  }

  /** Tells the operator when a code is coming, if this socket has none. */
  private nextCodeLines(): string[] {
    if (!this.phoneNumber || this.nextCodeAt === null) return [];
    const at = `${formatOperatorTime(this.nextCodeAt)} (${OPERATOR_TIMEZONE_LABEL})`;
    return this.isCodePaused
      ? ['', `WhatsApp is limiting pairing codes. Next try: about ${at}.`]
      : ['', `Next pairing code: about ${at}.`];
  }

  private async requestPairingCodeOnce(sock: WASocket, windowId: number): Promise<void> {
    if (!this.phoneNumber || this.hasConsideredCode) return;
    // Only the first QR may ask: a code requested later would expire with the socket in seconds.
    this.hasConsideredCode = true;
    if (this.nextCodeAt !== null && this.now() < this.nextCodeAt) return;

    const backoffMs = Math.min(CODE_BACKOFF_BASE_MS * 2 ** this.codesRequested, CODE_BACKOFF_MAX_MS);
    this.codesRequested += 1;
    this.nextCodeAt = this.now() + backoffMs;
    this.isCodePaused = false;
    try {
      const code = await sock.requestPairingCode(this.phoneNumber);
      if (windowId !== this.windowId) return;
      this.pairingCode = code;
      this.hasExpiredCode = false;
      this.hasUnpushedCode = true;
      console.log('Pairing code requested; delivered via alert channels.');
    } catch (err) {
      if (isRateLimited(err)) {
        this.nextCodeAt = this.now() + RATE_LIMIT_PAUSE_MS;
        this.isCodePaused = true;
      }
      console.error('Could not request a pairing code, falling back to QR only:', err);
    }
  }

  private async renderPng(qr: string): Promise<Buffer | null> {
    try {
      return await qrcode.toBuffer(qr, { type: 'png', scale: QR_PNG_SCALE, margin: QR_PNG_MARGIN });
    } catch (err) {
      console.error('Failed to render QR code as PNG:', err);
      return null;
    }
  }

  private async printToTerminal(qr: string): Promise<void> {
    try {
      console.log('Scan this QR code with your WhatsApp app:');
      console.log(await qrcode.toString(qr, { type: 'terminal', small: true }));
    } catch (err) {
      console.error('Failed to generate QR code:', err);
    }
  }
}

function formatOperatorTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { timeZone: OPERATOR_TIMEZONE });
}

/** Baileys rejects with a Boom whose `data` is the IQ error code, e.g. `rate-overlimit` (429). */
function isRateLimited(err: unknown): boolean {
  return (err as { data?: unknown } | null)?.data === RATE_LIMIT_STATUS;
}
