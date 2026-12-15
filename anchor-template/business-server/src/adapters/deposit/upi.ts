import { DepositProvider, DepositInstructions } from './DepositProvider.js';
import { qrDataUri as draw } from '../../qrSvg.js';

// ─── UPI deposit (intent + QR) ─────────────────────────────────────────────────
// Builds a standards UPI deep link (`upi://pay?...`) plus a scannable QR to the
// anchor's VPA, with the transaction memo as the note. On mobile the link opens
// the user's UPI app; on desktop they scan the QR.
//
// NOTE: this is the fiat-in UX. Confirming still simulates the collection in
// sandbox — verifying the INR actually arrived before releasing USDC requires a
// PSP collection webhook (Cashfree auto-collect / virtual accounts), which is
// credential-gated. So this is realistic UX, not yet a verified collection.

const VPA  = process.env.ANCHOR_UPI_VPA  ?? 'nordstern.anchor@upi';
const NAME = process.env.ANCHOR_UPI_NAME ?? 'NordStern Anchor';

export class UpiDepositProvider implements DepositProvider {
  async instructions({ inrAmount, memo }: {
    transactionId: string; inrAmount: string; usdcAmount: string; memo: string;
  }): Promise<DepositInstructions> {
    const params = new URLSearchParams({
      pa: VPA, pn: NAME, am: inrAmount, cu: 'INR', tn: `NordStern ${memo}`,
    });
    // UPI apps show a literal "+" in names and notes, so spaces have to be %20.
    const intentUrl = `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
    let qrDataUri: string | undefined;
    try {
      qrDataUri = draw(intentUrl);
    } catch { /* QR is best-effort; the intent link still works */ }

    return {
      label: 'Pay via UPI',
      lines: [`Amount: ₹${inrAmount}`, `UPI ID: ${VPA}`, `Reference: ${memo}`],
      note: 'Do not send real money. This is a test page: confirming releases test USDC without checking for a payment.',
      intentUrl,
      qrDataUri,
    };
  }

  // Sandbox UX — the collection isn't verified against a PSP webhook yet, so the
  // confirm click releases USDC (same as mock). A real UPI collection provider
  // would gate this on an auto-collect / virtual-account webhook.
  async isPaid(): Promise<boolean> {
    return true;
  }
}
