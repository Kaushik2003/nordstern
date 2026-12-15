import { z } from 'zod';

// What a founder sets when they launch an approved anchor. The server validates again.
export const redeemSchema = z.object({
  token: z.string().min(1, 'Paste the token from your approval email.'),
  fullName: z.string().min(2, 'Enter your full name.'),
  subdomain: z.string()
    .min(3, 'Use at least 3 characters.')
    .max(63, 'Use 63 characters or fewer.')
    .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, 'Use only small letters, numbers and hyphens.'),
  // external = Circle USDC, priced from a feed. self-issued = a token minted for this anchor at a
  // fixed price, testnet only.
  assetModel: z.enum(['external', 'self-issued']),
  assetCode: z.string().optional(),
  assetName: z.string().optional(),
  assetPriceInr: z.string().optional(),
  settlementCurrency: z.string(),
  // Per purchase, in the asset. Blank means the platform defaults.
  minTxn: z.string().optional(),
  maxTxn: z.string().optional(),
  displayName: z.string().optional(),
  logoUrl: z.string().url('Upload the logo again.').optional().or(z.literal('')),
  supportEmail: z.string().min(1, 'Customers need a way to reach you.').email('Enter an email like support@company.com.'),
  websiteUrl: z.string().url('Enter the full address, starting with https://').optional().or(z.literal('')),
  // A wrong key used to surface only when a customer tried to pay. Catch the shape here.
  razorpayKeyId: z.string().trim().regex(/^rzp_(test|live)_[A-Za-z0-9]{6,}$/, 'A key ID starts with rzp_test_ and is copied whole from Razorpay.'),
  razorpayKeySecret: z.string().trim().regex(/^\S*$/, 'Remove the spaces and line breaks.').min(16, 'This is too short to be a key secret. Copy the whole value from Razorpay.'),
  cashfreeAppId: z.string().optional(),
  cashfreeSecretKey: z.string().optional(),
}).superRefine((v, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.assetModel === 'self-issued') {
    if (!/^[A-Za-z0-9]{1,12}$/.test(v.assetCode ?? '')) issue('assetCode', 'Use 1 to 12 letters or numbers.');
    if (!(Number(v.assetPriceInr) > 0)) issue('assetPriceInr', 'Enter a price above ₹0.');
  }
  if (v.minTxn && !(Number(v.minTxn) > 0)) issue('minTxn', 'Enter an amount above 0.');
  if (v.maxTxn && !(Number(v.maxTxn) > 0)) issue('maxTxn', 'Enter an amount above 0.');
  if (v.minTxn && v.maxTxn && Number(v.minTxn) > Number(v.maxTxn)) issue('maxTxn', 'The largest must be at least the smallest.');
  if (!!v.cashfreeAppId !== !!v.cashfreeSecretKey) issue(v.cashfreeAppId ? 'cashfreeSecretKey' : 'cashfreeAppId', 'Enter both Cashfree values, or leave both empty.');
});

export type RedeemForm = z.infer<typeof redeemSchema>;
