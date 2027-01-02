import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WASocket } from '@whiskeysockets/baileys';
import { Pairing } from '../connection/Pairing.js';
import type { Alert, Notifier } from '../notify/Notifier.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const MINUTE = 60_000;

/** Exercises the real `qrcode` renderer, so no fake timers here. */
describe('Pairing', () => {
  let alerts: Alert[];
  let resolved: Array<{ key: string; subject: string }>;
  let notifier: Notifier;
  let sock: WASocket;

  beforeEach(() => {
    alerts = [];
    resolved = [];
    notifier = {
      send: vi.fn(async (alert: Alert) => { alerts.push(alert); }),
      resolve: vi.fn(async (key: string, update: { subject: string }) => {
        resolved.push({ key, subject: update.subject });
      }),
    };
    sock = { requestPairingCode: vi.fn(async () => 'ABCD1234') } as unknown as WASocket;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('attaches a real PNG rendering of the QR code', async () => {
    const pairing = new Pairing(notifier, undefined);

    await pairing.handleQr('2@abc/def+ghi==,jkl,mno', sock);

    const attachment = alerts[0]?.attachment;
    expect(attachment?.mime).toBe('image/png');
    expect(attachment?.data.subarray(0, 4)).toEqual(PNG_MAGIC);
  });

  it('includes the pairing code as the primary instruction', async () => {
    const pairing = new Pairing(notifier, '34600111222');

    await pairing.handleQr('2@abc', sock);

    expect(alerts[0]?.body).toContain('Pairing code: ABCD1234');
    expect(alerts[0]?.body).toContain('Link with phone number instead');
  });

  it('pushes immediately when a new socket issues a new code', async () => {
    let clock = 0;
    const pairing = new Pairing(notifier, '34600111222', () => clock);
    const nextSock = { requestPairingCode: vi.fn(async () => 'WXYZ5678') } as unknown as WASocket;

    await pairing.handleQr('2@abc', sock);
    clock += 5 * MINUTE;
    pairing.beginSocketWindow();
    await pairing.handleQr('2@def', nextSock);

    expect(alerts).toHaveLength(2);
    expect(alerts[1]?.body).toContain('Pairing code: WXYZ5678');
    expect(alerts[1]?.replaceKey).toBe(alerts[0]?.replaceKey);
  });

  it('keeps the push throttle across QR rotations on the same socket', async () => {
    let clock = 0;
    const pairing = new Pairing(notifier, '34600111222', () => clock);

    await pairing.handleQr('2@abc', sock);
    clock += 10_000;
    await pairing.handleQr('2@def', sock);

    expect(sock.requestPairingCode).toHaveBeenCalledTimes(1);
    expect(alerts).toHaveLength(1);
  });

  it('resets the rate limit and pairing code for a new window', async () => {
    let clock = 0;
    const pairing = new Pairing(notifier, '34600111222', () => clock);

    await pairing.handleQr('2@abc', sock);
    clock += 10_000;
    await pairing.handleQr('2@def', sock);
    expect(alerts).toHaveLength(1);

    await pairing.reset('linked');
    await pairing.handleQr('2@ghi', sock);
    expect(alerts).toHaveLength(2);
    expect(sock.requestPairingCode).toHaveBeenCalledTimes(2);
  });

  describe('pairing-code throttle', () => {
    // Each code request pushes a notification to the phone, and WhatsApp answers
    // rate-overlimit after a handful in a row.
    const rateLimited = () => Object.assign(new Error('rate-overlimit'), { data: 429 });

    /** Starts a new socket at `at` and returns how many codes were requested so far. */
    async function socketAt(pairing: Pairing, setClock: (ms: number) => void, at: number): Promise<number> {
      setClock(at);
      pairing.beginSocketWindow();
      await pairing.handleQr(`2@${at}`, sock);
      return (sock.requestPairingCode as ReturnType<typeof vi.fn>).mock.calls.length;
    }

    it('doubles the gap between codes, starting at 5 minutes', async () => {
      let clock = 0;
      const pairing = new Pairing(notifier, '34600111222', () => clock);
      const at = (ms: number) => socketAt(pairing, v => { clock = v; }, ms);

      expect(await at(0)).toBe(1);
      expect(await at(3 * MINUTE)).toBe(1);
      expect(await at(5 * MINUTE)).toBe(2);
      expect(await at(14 * MINUTE)).toBe(2);
      expect(await at(15 * MINUTE)).toBe(3);
      expect(await at(34 * MINUTE)).toBe(3);
      expect(await at(35 * MINUTE)).toBe(4);
    });

    it('never waits more than an hour between codes', async () => {
      let clock = 0;
      const pairing = new Pairing(notifier, '34600111222', () => clock);
      const at = (ms: number) => socketAt(pairing, v => { clock = v; }, ms);

      for (const minute of [0, 5, 15, 35, 75, 155]) await at(minute * MINUTE);
      expect(await at(214 * MINUTE)).toBe(6);
      expect(await at(215 * MINUTE)).toBe(7);
    });

    it('asks only on the first QR of a socket, so a code never arrives with seconds left', async () => {
      let clock = 0;
      const pairing = new Pairing(notifier, '34600111222', () => clock);

      await socketAt(pairing, v => { clock = v; }, 0);
      await socketAt(pairing, v => { clock = v; }, 4 * MINUTE);
      clock = 6 * MINUTE;
      await pairing.handleQr('2@rotated', sock);

      expect(sock.requestPairingCode).toHaveBeenCalledTimes(1);
    });

    it('sends the QR alone with the time of the next code while waiting', async () => {
      let clock = new Date('2026-12-17T08:00:00+01:00').getTime();
      const start = clock;
      const pairing = new Pairing(notifier, '34600111222', () => clock);

      await socketAt(pairing, v => { clock = v; }, start);
      await pairing.reset('superseded');
      await socketAt(pairing, v => { clock = v; }, start + 2 * MINUTE);

      const body = alerts.at(-1)?.body ?? '';
      expect(body).not.toContain('Pairing code:');
      expect(body).toContain('scan the attached QR code');
      expect(alerts.at(-1)?.copyText).toBeUndefined();
      expect(body).toContain('Next pairing code: about 08:05:00 (Madrid time).');
    });

    it('pauses codes for an hour after rate-overlimit, even across a credential reset', async () => {
      let clock = new Date('2026-12-17T08:00:00+01:00').getTime();
      const start = clock;
      const pairing = new Pairing(notifier, '34600111222', () => clock);
      const at = (ms: number) => socketAt(pairing, v => { clock = v; }, start + ms);
      (sock.requestPairingCode as ReturnType<typeof vi.fn>).mockRejectedValueOnce(rateLimited());

      expect(await at(0)).toBe(1);
      await pairing.reset('superseded');
      expect(await at(10 * MINUTE)).toBe(1);
      expect(alerts.at(-1)?.body).toContain(
        'WhatsApp is limiting pairing codes. Next try: about 09:00:00 (Madrid time).',
      );
      expect(await at(60 * MINUTE)).toBe(2);
    });

    it('starts over with an immediate code once the bot was linked', async () => {
      let clock = 0;
      const pairing = new Pairing(notifier, '34600111222', () => clock);

      await socketAt(pairing, v => { clock = v; }, 0);
      await pairing.reset('linked');

      expect(await socketAt(pairing, v => { clock = v; }, MINUTE)).toBe(2);
    });
  });

  it('offers the pairing code as copyable text', async () => {
    const pairing = new Pairing(notifier, '34600111222');

    await pairing.handleQr('2@abc', sock);

    expect(alerts[0]?.copyText).toBe('ABCD1234');
  });

  it('has nothing to copy without a pairing code', async () => {
    const pairing = new Pairing(notifier, undefined);

    await pairing.handleQr('2@abc', sock);

    expect(alerts[0]?.copyText).toBeUndefined();
  });

  it('keeps one replace key per pairing window and changes it on reset', async () => {
    let clock = 0;
    const pairing = new Pairing(notifier, undefined, () => clock);

    await pairing.handleQr('2@abc', sock);
    clock += 100_000;
    pairing.beginSocketWindow();
    await pairing.handleQr('2@def', sock);
    await pairing.reset('linked');
    await pairing.handleQr('2@ghi', sock);

    expect(alerts).toHaveLength(3);
    expect(alerts[0]!.replaceKey).toBeDefined();
    expect(alerts[1]!.replaceKey).toBe(alerts[0]!.replaceKey);
    expect(alerts[2]!.replaceKey).not.toBe(alerts[0]!.replaceKey);
  });

  it('resolves the pushed alert as linked when the window closes after a link', async () => {
    const pairing = new Pairing(notifier, '34600111222');

    await pairing.handleQr('2@abc', sock);
    await pairing.reset('linked');

    expect(resolved).toEqual([{ key: alerts[0]!.replaceKey, subject: 'WhatsApp re-link complete' }]);
  });

  it('resolves the pushed alert as superseded when credentials are reset again', async () => {
    const pairing = new Pairing(notifier, '34600111222');

    await pairing.handleQr('2@abc', sock);
    await pairing.reset('superseded');

    expect(resolved[0]?.subject).toBe('WhatsApp re-link instructions superseded');
  });

  it('does not resolve anything when nothing was pushed in the window', async () => {
    const pairing = new Pairing(notifier, '34600111222');

    await pairing.reset('linked');

    expect(resolved).toHaveLength(0);
  });

  it('drops a QR that was still rendering when the window was reset', async () => {
    const pending = Promise.withResolvers<string>();
    (sock.requestPairingCode as ReturnType<typeof vi.fn>).mockImplementationOnce(() => pending.promise);
    const pairing = new Pairing(notifier, '34600111222');

    const inFlight = pairing.handleQr('2@stale', sock);
    await vi.waitFor(() => expect(sock.requestPairingCode).toHaveBeenCalledTimes(1));
    await pairing.reset('linked');
    pending.resolve('STALE123');
    await inFlight;

    expect(alerts).toHaveLength(0);
    expect(resolved).toHaveLength(0);

    await pairing.handleQr('2@fresh', sock);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.copyText).toBe('ABCD1234');
  });

  describe('expired code', () => {
    const start = new Date('2026-12-17T08:00:00+01:00').getTime();

    it('rewrites the alert when the socket that issued the code closes', async () => {
      const pairing = new Pairing(notifier, '34600111222', () => start);
      await pairing.handleQr('2@abc', sock);

      await pairing.expireCode();

      const expired = alerts[1]!;
      expect(expired.replaceKey).toBe(alerts[0]!.replaceKey);
      expect(expired.body).toContain('The pairing code has expired');
      expect(expired.body).toContain('Next pairing code: about 08:05:00 (Madrid time).');
      expect(expired.body).not.toContain('ABCD1234');
      expect(expired.copyText).toBeUndefined();
      expect(expired.attachment).toBeUndefined();
    });

    it('keeps saying so on later pushes until a new code arrives', async () => {
      let clock = start;
      const pairing = new Pairing(notifier, '34600111222', () => clock);
      await pairing.handleQr('2@abc', sock);
      await pairing.expireCode();

      clock += 2 * MINUTE;
      pairing.beginSocketWindow();
      await pairing.handleQr('2@def', sock);
      expect(alerts.at(-1)?.body).toContain('The previous pairing code has expired.');

      clock += 5 * MINUTE;
      pairing.beginSocketWindow();
      await pairing.handleQr('2@ghi', sock);
      expect(alerts.at(-1)?.body).toContain('Pairing code: ABCD1234');
      expect(alerts.at(-1)?.body).not.toContain('previous pairing code has expired');
    });

    it('sends nothing when there was no code', async () => {
      const pairing = new Pairing(notifier, undefined);
      await pairing.handleQr('2@abc', sock);

      await pairing.expireCode();

      expect(alerts).toHaveLength(1);
    });
  });

  describe('terminal QR', () => {
    const TERMINAL_QR_HEADER = 'Scan this QR code with your WhatsApp app:';

    function terminalPrints(): number {
      return (console.log as ReturnType<typeof vi.fn>).mock.calls
        .filter(call => call[0] === TERMINAL_QR_HEADER).length;
    }

    it('prints the QR when no remote channel is configured', async () => {
      const pairing = new Pairing(notifier, '34600111222', Date.now, { hasRemoteChannels: false });

      await pairing.handleQr('2@abc', sock);

      expect(terminalPrints()).toBe(1);
    });

    it('skips the QR when a remote channel carries it and a pairing code exists', async () => {
      const pairing = new Pairing(notifier, '34600111222', Date.now, { hasRemoteChannels: true });

      await pairing.handleQr('2@abc', sock);

      expect(terminalPrints()).toBe(0);
      expect(alerts[0]?.copyText).toBe('ABCD1234');
    });

    it('prints the QR when remote channels exist but no phone number is configured', async () => {
      const pairing = new Pairing(notifier, undefined, Date.now, { hasRemoteChannels: true });

      await pairing.handleQr('2@abc', sock);

      expect(terminalPrints()).toBe(1);
    });

    it('prints the QR when the pairing code request failed, so there is still a way in', async () => {
      (sock.requestPairingCode as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('not-authorized'));
      const pairing = new Pairing(notifier, '34600111222', Date.now, { hasRemoteChannels: true });

      await pairing.handleQr('2@abc', sock);
      await pairing.handleQr('2@def', sock);

      expect(terminalPrints()).toBe(2);
    });

    it('prints the QR when the throttle leaves the socket without a code', async () => {
      let clock = 0;
      const pairing = new Pairing(notifier, '34600111222', () => clock, { hasRemoteChannels: true });

      await pairing.handleQr('2@abc', sock);
      clock += MINUTE;
      pairing.beginSocketWindow();
      await pairing.handleQr('2@def', sock);

      expect(terminalPrints()).toBe(1);
    });

    it('prints every rotation while the QR is the only way in', async () => {
      const pairing = new Pairing(notifier, undefined, Date.now, { hasRemoteChannels: false });

      await pairing.handleQr('2@abc', sock);
      await pairing.handleQr('2@def', sock);

      expect(terminalPrints()).toBe(2);
    });
  });

  it('works with a notifier that cannot resolve', async () => {
    const plain: Notifier = { send: vi.fn(async () => {}) };
    const pairing = new Pairing(plain, '34600111222');

    await pairing.handleQr('2@abc', sock);

    await expect(pairing.reset('linked')).resolves.toBe(true);
  });

  it('reports whether a re-link alert was pushed in the window that ended', async () => {
    const pairing = new Pairing(notifier, undefined);

    await expect(pairing.reset('linked')).resolves.toBe(false);
    await pairing.handleQr('2@abc', sock);
    await expect(pairing.reset('linked')).resolves.toBe(true);
  });

  it('states why the session was lost and until when the code is valid', async () => {
    const clock = new Date('2026-11-08T08:54:24+01:00').getTime();
    const pairing = new Pairing(notifier, '34600111222', () => clock);

    await pairing.reset('superseded', 'Connection Failure (status 401)');
    await pairing.handleQr('2@abc', sock);

    expect(alerts[0]?.body).toContain('The WhatsApp session was lost: Connection Failure (status 401)');
    expect(alerts[0]?.body).toContain('Valid until about 08:57:04 (Madrid time).');
  });

  it('forgets the loss reason once the bot is linked', async () => {
    const pairing = new Pairing(notifier, undefined);
    await pairing.reset('superseded', 'Logged out');
    await pairing.reset('linked');

    await pairing.handleQr('2@abc', sock);

    expect(alerts[0]?.body).not.toContain('session was lost');
  });
});
