import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Sent = { to: string; subject: string; html: string };
const sent: Sent[] = [];
// No email leaves the machine: the console mailer is replaced before the module loads.
vi.mock('../../../config/env.js', () => ({ env: {} }));
vi.mock('../../logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../resend.js', () => ({ ResendMailer: class {} }));
vi.mock('../console.js', () => ({ ConsoleMailer: class { async send(m: Sent) { sent.push(m); } } }));

let m: typeof import('../index.js');
beforeAll(async () => { m = await import('../index.js'); });
afterEach(() => { sent.length = 0; });

describe('email templates', () => {
  it('escapes names, so an application cannot put markup or links into an email', async () => {
    await m.sendApplicationReceivedEmail('a@example.test', '<a href="https://evil.example">Click</a>');
    expect(sent[0].html).not.toContain('<a href="https://evil.example">');
    expect(sent[0].html).toContain('&#60;a href');
  });

  it('keeps a name with line breaks on one subject line', async () => {
    await m.sendInvitationEmail('a@example.test', 'Kite\r\nBcc: x@example.test', 'https://example.test/i?token=1');
    expect(sent[0].subject).not.toMatch(/[\r\n]/);
  });

  it('puts the code first in the subject and names the anchor to its customers', async () => {
    await m.sendOtpEmail('a@example.test', '123456', { audience: 'customer', anchorName: 'Kite Exchange' });
    expect(sent[0].subject).toBe('123456 is your code for Kite Exchange');
    expect(sent[0].html).toContain('Sign in to Kite Exchange');
    expect(sent[0].html).toContain('>123456<');
  });

  it('links a mainnet issuer to the public explorer', async () => {
    await m.sendAnchorLiveEmail('a@example.test', 'Kite', { slug: 'kite', homeDomain: 'kite.nordstern.live', assetIssuer: 'G'.repeat(56), network: 'mainnet' });
    expect(sent[0].html).toContain('stellar.expert/explorer/public/account/');
  });
});
