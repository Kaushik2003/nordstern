import { env } from '../../config/env.js';
import { logger } from '../logger.js';
import { ResendMailer } from './resend.js';
import { ConsoleMailer } from './console.js';

export interface Mailer {
  send(msg: { to: string; subject: string; html: string }): Promise<void>;
}

// Resend when configured; console (logs links) otherwise — keeps dev unblocked.
export const mailer: Mailer = env.RESEND_API_KEY ? new ResendMailer() : new ConsoleMailer();
if (!env.RESEND_API_KEY) {
  logger.warn('RESEND_API_KEY not set — OTP + onboarding emails will be logged to the console (dev)');
}

// ── Shared layout ─────────────────────────────────────────────────────────────
// Inline styles and tables only, because mail clients drop everything else. Colours are the ones in
// docs/design/DESIGN.md. The strip above the card is the two halves of a transfer: bank black, Stellar purple.
const PAPER = '#f2f2f0';
const CANVAS = '#ffffff';
const INK = '#000000';
const MUTED = '#44443f';
const LINE = '#cfcfca';
const ACTION = '#000000';
const PURPLE = '#45278f';
const LOGO = 'https://www.nordstern.live/logo-dark.png';
// Apple Mail and a few others load web fonts. Gmail and Outlook do not, so the fallback is plain Helvetica or Arial.
const FONTS = 'https://www.nordstern.live/site/fonts';
const FONT_CSS = `@font-face{font-family:Archivo;font-weight:100 900;src:url(${FONTS}/Archivo-Variable.woff2) format("woff2")}@font-face{font-family:Clear;src:url(${FONTS}/ClearSansText-Regular.woff2) format("woff2")}`;
const HEAD = 'Archivo,Helvetica,Arial,sans-serif';
const FONT = 'Clear,Helvetica,Arial,sans-serif';

/** Names and links come from people's input, so nothing reaches the HTML without this. */
export const escapeHtml = (v: string): string => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Subjects are one line. A name with a line break in it must not start a new header. */
const oneLine = (v: string): string => v.replace(/\s+/g, ' ').trim();
const bold = (v: string) => `<b style="color:${INK}">${escapeHtml(v)}</b>`;
const p = (html: string) => `<p style="margin:0 0 14px">${html}</p>`;
const link = (href: string, text: string) => `<a href="${escapeHtml(href)}" style="color:${PURPLE}">${escapeHtml(text)}</a>`;

interface Layout {
  heading: string;
  /** Already-escaped HTML. Everything else here is plain text. */
  body: string;
  /** The first line an inbox shows after the subject. */
  preview: string;
  cta?: { label: string; url: string };
  footnote?: string;
  /** Who the email is from, as the reader knows them. A customer knows the anchor, not NordStern. */
  from?: string;
}

function layout(o: Layout): string {
  const brand = o.from
    ? `<span style="font-family:${HEAD};font-size:18px;font-weight:700;color:${INK}">${escapeHtml(o.from)}</span>`
    : `<img src="${LOGO}" width="28" height="28" alt="" style="vertical-align:middle;border:0"> <span style="vertical-align:middle;font-family:${HEAD};font-size:18px;font-weight:700;color:${INK}">NordStern</span>`;
  const button = o.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td bgcolor="${ACTION}" style="border-radius:4px"><a href="${escapeHtml(o.cta.url)}" style="display:inline-block;padding:14px 22px;font-family:${HEAD};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(o.cta.label)}</a></td></tr></table>
       <p style="margin:16px 0 0;font-size:14px;line-height:1.55;color:${MUTED}">If the button does not work, open this link:<br><a href="${escapeHtml(o.cta.url)}" style="color:${PURPLE};word-break:break-all">${escapeHtml(o.cta.url)}</a></p>`
    : '';
  const footnote = o.footnote ? `<p style="margin:24px 0 0;padding-top:18px;border-top:1px solid ${LINE};font-size:14px;line-height:1.55;color:${MUTED}">${escapeHtml(o.footnote)}</p>` : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(o.heading)}</title><style>${FONT_CSS}</style></head>
<body style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(o.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};font-family:${FONT}"><tr><td align="center" style="padding:36px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;text-align:left">
    <tr><td style="padding:0 4px 18px">${brand}</td></tr>
    <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="50%" height="6" bgcolor="${ACTION}" style="font-size:0;line-height:6px">&nbsp;</td><td width="50%" height="6" bgcolor="${PURPLE}" style="font-size:0;line-height:6px">&nbsp;</td></tr></table></td></tr>
    <tr><td style="padding:30px 28px 32px;background:${CANVAS};border:1px solid ${LINE};border-top:0">
      <h1 style="margin:0 0 14px;font-family:${HEAD};font-size:30px;line-height:1.1;font-weight:600;letter-spacing:-1px;color:${INK}">${escapeHtml(o.heading)}</h1>
      <div style="font-size:16px;line-height:1.6;color:${MUTED}">${o.body}</div>
      ${button}${footnote}
    </td></tr>
    <tr><td style="padding:18px 4px 0;font-size:13px;line-height:1.5;color:${MUTED}">${o.from ? `${escapeHtml(o.from)} runs on NordStern.` : 'NordStern runs the software behind Stellar anchors.'}</td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** Plain text, so it can be selected, copied and read aloud as one code. */
const codeBlock = (code: string) => `<p style="margin:20px 0;padding:18px 0;background:#f4f1fd;border-radius:4px;text-align:center;font-size:34px;line-height:1.2;font-weight:700;letter-spacing:6px;color:${PURPLE}">${escapeHtml(code)}</p>`;

async function deliver(to: string, subject: string, html: string): Promise<void> {
  await mailer.send({ to, subject, html });
}

// Lifecycle senders NEVER throw — onboarding must not fail because an email bounced.
// (OTP is the exception below: auth flows decide how to handle a send failure.)
async function fireAndForget(kind: string, to: string, subject: string, html: string): Promise<void> {
  try { await deliver(to, subject, html); }
  catch (err) { logger.warn({ err, kind, to }, 'onboarding email send failed'); }
}

// ── OTP (auth) — may throw so the caller can react ────────────────────────────
// The message is tailored to WHO is signing in, so an operator and a customer never get the
// same generic email:
//   • operator → their NordStern operator console (manages the anchor)
//   • customer → their account on a specific anchor (buy/sell), named when we know it
export type OtpAudience = 'operator' | 'customer';
export interface OtpContext { audience: OtpAudience; anchorName?: string }

export async function sendOtpEmail(to: string, code: string, ctx: OtpContext = { audience: 'operator' }) {
  const anchor = ctx.audience === 'customer' ? oneLine(ctx.anchorName ?? '') : '';
  const place = ctx.audience === 'operator' ? 'your NordStern console' : anchor || 'your account';

  await deliver(to, `${code} is your code for ${anchor || (ctx.audience === 'operator' ? 'the NordStern console' : 'signing in')}`, layout({
    from: anchor || undefined,
    heading: `Sign in to ${place}`,
    preview: 'It works for 10 minutes. Do not share it with anyone.',
    body: `${p('Enter this code on the sign-in page you have open.')}${codeBlock(code)}<p style="margin:0">It works for 10 minutes. Never share it. Nobody from ${anchor ? `${escapeHtml(anchor)} or ` : ''}NordStern will ask you for it.</p>`,
    footnote: 'If you did not try to sign in, ignore this email. Nobody can get in without the code.',
  }));
}

// Generic invitation, used by the operator invitation flow.
export async function sendInvitationEmail(to: string, orgName: string, inviteUrl: string) {
  const org = oneLine(orgName);
  await fireAndForget('invitation', to, `You are invited to join ${org} on NordStern`, layout({
    heading: `Join ${org}`,
    preview: 'Accept to get access to its operator console.',
    body: `<p style="margin:0">You have been invited to join ${bold(org)} on NordStern.</p>`,
    cta: { label: 'Accept the invitation', url: inviteUrl },
    footnote: 'If you were not expecting this, ignore it. Nothing happens until you accept.',
  }));
}

// ── Onboarding lifecycle ──────────────────────────────────────────────────────

// Sent the moment a business submits an application.
export async function sendApplicationReceivedEmail(to: string, businessName: string) {
  const name = oneLine(businessName);
  await fireAndForget('application.received', to, 'We have your NordStern application', layout({
    heading: 'We have your application',
    preview: 'A person on our team reads every application. There is nothing to do for now.',
    body: `${p(`Thank you for applying to run an anchor${name ? ` for ${bold(name)}` : ''}.`)}<p style="margin:0">A person on our team reads every application. We will email you with a decision, or with questions if we have any. There is nothing to do for now.</p>`,
  }));
}

// Sent on approval. Carries the one-time redeem link that starts provisioning.
export async function sendApplicationApprovedEmail(to: string, businessName: string, redeemUrl: string) {
  const name = oneLine(businessName);
  await fireAndForget('application.approved', to, 'Your NordStern application is approved', layout({
    heading: 'You can set up your anchor',
    preview: 'Use the link within 7 days. It works once.',
    body: `${p(`We approved the application${name ? ` from ${bold(name)}` : ''}.`)}<p style="margin:0">You will choose a web address, an asset and your branding. Have a support email address and your payment provider keys ready.</p>`,
    cta: { label: 'Set up your anchor', url: redeemUrl },
    footnote: 'The link works once and expires in 7 days. Do not forward this email: anyone with the link can use it.',
  }));
}

// Sent on rejection.
export async function sendApplicationRejectedEmail(to: string, businessName: string) {
  const name = oneLine(businessName);
  await fireAndForget('application.rejected', to, 'Our decision on your NordStern application', layout({
    heading: 'We cannot approve your application',
    preview: 'You can reply if you think we missed something.',
    body: `${p(`We reviewed the application${name ? ` from ${bold(name)}` : ''} and cannot approve it at this time.`)}<p style="margin:0">If you think we missed something, or your situation changes, reply to this email and we will look again.</p>`,
  }));
}

// Sent when provisioning finishes and the anchor is live. Carries the anchor's real
// coordinates (the same evidence the redeem success screen shows), the operator console
// link, and the operating terms.
export interface AnchorLiveDetails {
  slug: string;
  homeDomain: string;               // <slug>.nordstern.live
  assetCode?: string;
  assetIssuer?: string;
  network?: 'testnet' | 'mainnet';
  termsUrl?: string;
}

const emailRow = (label: string, valueHtml: string) => `<tr>
    <td style="padding:10px 12px 10px 0;border-top:1px solid ${LINE};font-size:15px;color:${MUTED};vertical-align:top">${label}</td>
    <td style="padding:10px 0;border-top:1px solid ${LINE};font-size:15px;color:${INK};text-align:right;word-break:break-word">${valueHtml}</td>
  </tr>`;

export async function sendAnchorLiveEmail(to: string, businessName: string, d: AnchorLiveDetails) {
  const name = oneLine(businessName);
  const net = d.network ?? 'testnet';
  const appUrl = `https://${d.homeDomain}`;
  const termsUrl = d.termsUrl ?? 'https://www.nordstern.live/terms';
  // stellar.expert calls mainnet "public".
  const issuerUrl = `https://stellar.expert/explorer/${net === 'mainnet' ? 'public' : 'testnet'}/account/${d.assetIssuer}`;

  const rows = [
    emailRow('Customer app', link(appUrl, d.homeDomain)),
    emailRow('Network', net === 'testnet' ? 'Stellar testnet, no real money' : 'Stellar mainnet, real money'),
    d.assetCode ? emailRow('Asset', `<b>${escapeHtml(d.assetCode)}</b>`) : '',
    d.assetIssuer ? emailRow('Issuer account', link(issuerUrl, `${d.assetIssuer.slice(0, 6)}…${d.assetIssuer.slice(-6)}`)) : '',
    emailRow('Service file for wallets', link(`${appUrl}/.well-known/stellar.toml`, 'stellar.toml')),
  ].join('');

  await fireAndForget('anchor.live', to, `${name ? `${name}: your` : 'Your'} anchor is ready`, layout({
    heading: 'Your anchor is ready',
    preview: `${d.homeDomain} is running on Stellar ${net}.`,
    body: `${p(`${name ? `The anchor for ${bold(name)}` : 'It'} is running. Sign in to the operator console with this email address, then make a small test purchase before you share the customer app.`)}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`,
    cta: { label: 'Open the operator console', url: `https://console-${d.slug}.nordstern.live` },
    footnote: `NordStern provides the infrastructure; you operate the anchor and are responsible for your own regulatory compliance (including any VDA/VDASP registration and FIU-IND obligations) before moving real funds. ${net === 'testnet' ? 'This testnet anchor is for evaluation. ' : ''}By launching and operating it you agree to the NordStern Operator Terms: ${termsUrl}`,
  }));
}
