import type { Metadata } from "next";
import { Columns, Links, Page, Rows, Section } from "@/components/page";
import { ROUTES, STELLAR, docs } from "@/lib/links";

export const metadata: Metadata = {
  title: "Identity",
  description: "How a customer’s identity is checked with NordStern, who sees the result, and what is not built yet.",
  alternates: { canonical: ROUTES.identity },
};

export default function IdentityPage() {
  return (
    <Page
      shot={{ src: "/site/app/identity-check.webp", height: 552, alt: "Verify your identity: photograph your ID, then take a selfie." }}
      title="One identity check, then straight to the transfer."
      lead="A customer photographs an ID and takes a selfie once. After that, they only need to prove a wallet is theirs."
      primary={{ label: "Contact the team", href: ROUTES.contact }}
      secondary={{ label: "How it fits together", href: docs("getting-started/concepts") }}
    >
      <Section tone="paper" title="Asked when it is needed">
        <Columns items={[
          { name: "Before money moves", text: "The check appears when a customer is about to move money, not when they sign up. The page says who is asking and what they will need." },
          { name: "Results, not documents", text: "Didit runs the check in its own window. The anchor stores the result, not the documents." },
          { name: "Simulated on testnet", text: "On testnet the check can be simulated, and the page says when it is." },
        ]} />
      </Section>
      <Section title="Where each part stands">
        <Rows items={[
          { name: "Identity check", text: "Document and selfie through Didit, behind an interface that also has a labelled mock.", end: "Built" },
          { name: "Proof of wallet", text: "The customer signs a one-time message. The wallet is then linked to their account.", end: "Built" },
          { name: "Passkey wallet", text: "A wallet opened with a fingerprint or face instead of a recovery phrase. Deposits only, and its contracts have not been audited.", end: "Testnet only" },
          { name: "One check for several anchors", text: "An approved check is accepted by other anchors that meet the same customer.", end: "Built" },
          { name: "Asking before it is shared", text: "The customer should agree before a second anchor relies on their check. Today the approval carries over without asking.", end: "Not built yet" },
        ]} />
      </Section>
      <Section title="Reference">
        <Links items={[
          { label: "Didit setup", href: docs("developers/kyc-didit"), text: "Connect your own Didit account." },
          { label: "Customer identity standard", href: STELLAR.sep(12), text: "SEP-12, the Stellar standard wallets use." },
          { label: "Wallet sign-in standard", href: STELLAR.sep(10), text: "SEP-10, the one-time message a wallet signs." },
          { label: "Compliance notes", href: docs("getting-started/compliance"), text: "What we know, and what needs your lawyer." },
        ]} />
      </Section>
    </Page>
  );
}
