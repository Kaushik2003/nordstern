import type { Metadata } from "next";
import { Page, Section } from "@/components/page";
import { MAILTO, ROUTES } from "@/lib/links";

// Where a question is also on the landing page, keep the two answers the same.
const QUESTIONS = [
  { q: "What is a Stellar anchor?", a: "A business that takes rupees and sends the same value as tokens on the Stellar network, then takes the tokens back and returns rupees. The tokens are backed by money the anchor holds." },
  { q: "What do we need to bring?", a: "A banking relationship, the liquidity to back deposits, and your own advice on licensing. NordStern does not decide your regulatory position or hold your licences." },
  { q: "What does NordStern run?", a: "The Stellar servers, a separate database for your anchor, the customer app and the operator console. Payment and identity providers plug in, so you can change them later." },
  { q: "Which providers can we use?", a: "There are adapters for Razorpay collections, Cashfree payouts and Didit identity checks. Using them live needs your own provider accounts and a review before launch." },
  { q: "Who holds the customer’s keys?", a: "The customer. They sign with their own Stellar wallet. Passkey wallets are available on testnet, and their contracts have not been audited." },
  { q: "Which limits and fees apply?", a: "Only the minimum and maximum deposit are enforced today, in USDC. No fee is charged." },
  { q: "Is any of this using real money?", a: "No. Transfers run on Stellar testnet, where tokens have no value, and bank transfers are simulated." },
  { q: "What happens if a transfer gets stuck?", a: "It stays on record in its last confirmed state. If a payout is unclear, the system asks the provider what happened instead of sending it again, and an operator can step in." },
  { q: "How does a pilot start?", a: "Apply with your market and banking setup. We review each application by hand, then set up your anchor on testnet." },
];

const schema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: QUESTIONS.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
};

export const metadata: Metadata = {
  title: "Questions",
  description: "Common questions about running a Stellar anchor with NordStern.",
  alternates: { canonical: ROUTES.faq },
};

export default function FaqPage() {
  return (
    <Page title="Questions people ask before they apply." lead="If yours is not here, email us." primary={{ label: "Email the team", href: MAILTO.hello }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
      <Section tone="paper">
        <div className="questions">
          {QUESTIONS.map((item, i) => (
            <details key={item.q} open={i === 0}>
              <summary>{item.q}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12M2 8h12" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg></summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </Section>
    </Page>
  );
}
