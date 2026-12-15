import { z } from 'zod';
import {
  COUNTRIES,
  EXPANDING_SOON,
  FIAT,
  LIVE_FIAT,
  MARKETS,
  RAILS,
  allAvailable,
  isAvailable,
} from '@/lib/onboarding/availability';

// ─── NordStern onboarding (business-facing, no Stellar internals) ────────────────
// A business tells us WHO they are and WHAT product they want to run. They never
// touch Stellar keypairs, asset issuance, SEP config, or a KYC vendor — NordStern
// provisions all of that and centrally owns identity verification. Secret payment
// credentials (Razorpay/Cashfree keys) are collected LATER, at invitation redemption
// (post-approval, one-time-token gated) — never in this pre-approval public form.
//
// Availability gating: the form renders every country/market/rail but only lets a
// founder pick the ones NordStern serves today. These refinements are the backstop —
// they reject anything the UI shouldn't have allowed through in the first place.

const publicEmailDomains = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'aol.com', 'protonmail.com'];
export const isPublicEmail = (email: string) =>
  publicEmailDomains.some((d) => email.toLowerCase().endsWith(`@${d}`));

// Step 1 — Business Profile. Only registration status/number are optional so a
// business can pick Test Mode and experiment without any legal paperwork.
export const businessProfileSchema = z.object({
  legalEntityName: z.string().min(2, 'Enter the registered name of the business.'),
  contactPerson: z.string().min(2, 'Enter your full name.'),
  businessEmail: z.string().email('Enter an email like name@company.com.'),
  country: z
    .string()
    .min(1, 'Country is required.')
    .refine((c) => isAvailable(COUNTRIES, c), EXPANDING_SOON),
  supportedFiat: z
    .string()
    .min(1, 'Select the fiat currency you settle in.')
    .refine((f) => isAvailable(FIAT, f), `${LIVE_FIAT} is the only settlement currency available today.`),
  targetMarkets: z
    .array(z.string())
    .min(1, 'Select at least one market.')
    .refine((m) => allAvailable(MARKETS, m), EXPANDING_SOON),
  corporateWebsiteUrl: z
    .string()
    .url('Enter the full address, starting with https://')
    .optional()
    .or(z.literal('')),
  // The select's placeholder submits `''`, which an optional enum rejects — accept it
  // the same way the optional URL above does, or the whole step fails validation.
  businessRegistrationStatus: z
    .enum(['registered', 'in_progress', 'not_registered'])
    .optional()
    .or(z.literal('')),
  companyRegistrationNumber: z.string().optional(),
});

const amount = z.string().min(1, 'Enter an amount.').refine((v) => Number(v) > 0, 'Enter an amount above 0.');

// Step 2 — Product & Rails. `mode` stays a two-value enum so the wire contract with
// platform-api is unchanged, but only `test` can be submitted today: Production is
// shown as "coming soon" and rejected here as a backstop. Test provisions a testnet
// anchor with zero legal gating.
export const productSchema = z
  .object({
    mode: z.enum(['test', 'production']),
    supportedRails: z
      .array(z.string())
      .min(1, 'Choose at least one way for customers to pay.')
      .refine((r) => allAvailable(RAILS, r), 'That payment method is not available yet.'),
    minTransactionBound: amount,
    maxTransactionBound: amount,
    feeArchitectureType: z.enum(['Flat Fee Only', 'Percentage Fee Only', 'Hybrid Fee (Flat + %)'], {
      message: 'Choose how you plan to charge.',
    }),
    flatFeeValue: z.string().optional(),
    percentageFeeValue: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (Number(data.minTransactionBound) > Number(data.maxTransactionBound)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'The largest order must be at least the smallest.', path: ['maxTransactionBound'] });
    }
    if (data.mode !== 'test') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Production is coming soon. Test Mode is available today.',
        path: ['mode'],
      });
    }
    if (data.feeArchitectureType === 'Flat Fee Only' || data.feeArchitectureType === 'Hybrid Fee (Flat + %)') {
      if (!data.flatFeeValue || data.flatFeeValue.trim() === '') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter the flat fee.', path: ['flatFeeValue'] });
      }
    }
    if (data.feeArchitectureType === 'Percentage Fee Only' || data.feeArchitectureType === 'Hybrid Fee (Flat + %)') {
      if (!data.percentageFeeValue || data.percentageFeeValue.trim() === '') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter the percentage.', path: ['percentageFeeValue'] });
      }
    }
  });

export const onboardingSchema = z.object({
  companyProfile: businessProfileSchema,
  product: productSchema,
});

export type OnboardingFormValues = z.infer<typeof onboardingSchema>;
