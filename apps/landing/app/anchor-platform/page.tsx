import type { Metadata } from "next";
import { Columns, Links, Page, Section } from "@/components/page";
import { EXTERNAL, ROUTES, STELLAR, docs } from "@/lib/links";

export const metadata: Metadata = {
  title: "Anchor servers",
  description: "The Stellar Anchor Platform, run for you: what wallets ask an anchor, and what answers them.",
  alternates: { canonical: ROUTES.anchorPlatform },
};

export default function AnchorPlatformPage() {
  return (
    <Page
      shot={{ src: "/site/app/payment-status.webp", height: 790, alt: "A purchase in progress. The bank side is being checked and the Stellar side has not been sent." }}
      title="The servers wallets talk to, run for you."
      lead="Stellar wallets expect every anchor to answer the same questions in the same way. We run Stellar’s own Anchor Platform for that, and connect it to your business."
      primary={{ label: "Apply for a pilot", href: EXTERNAL.register }}
      secondary={{ label: "Read the Stellar docs", href: STELLAR.anchorPlatform }}
    >
      <Section title="What a wallet asks, and what answers" lead="Each answer follows a published Stellar standard, called a SEP.">
        <Columns items={[
          { name: "Who are you, and what do you offer?", text: "A public file lists your accounts, your tokens and where to find each service.", end: <a href={STELLAR.sep(1)}>SEP-1</a> },
          { name: "How do I prove this wallet is mine?", text: "The wallet signs a one-time message. Nothing is paid, and no key leaves the wallet. Passkey wallets use SEP-45 for the same step.", end: <a href={STELLAR.sep(10)}>SEP-10</a> },
          { name: "What do you need to know about me?", text: "Your identity provider runs the check. The wallet only learns whether it passed.", end: <a href={STELLAR.sep(12)}>SEP-12</a> },
          { name: "How do I pay in or cash out?", text: "The wallet opens a page with your name on it. The customer enters an amount, pays, and follows the transfer there.", end: <a href={STELLAR.sep(24)}>SEP-24</a> },
        ]} />
      </Section>
      <Section tone="paper" title="Your page, inside their wallet">
        <div className="two-texts">
          <p>A customer who already has a Stellar wallet installs nothing new. Their wallet opens your payment page, with your name and your limits.</p>
          <p>The page says where the bank payment and the Stellar payment each stand, in words, and updates as each one is confirmed.</p>
        </div>
      </Section>
      <Section title="Reference">
        <Links items={[
          { label: "Business server", href: docs("engineering/business-server"), text: "Where your rates, limits and approvals are decided." },
          { label: "How money moves", href: docs("engineering/money-flow"), text: "A deposit and a withdrawal, step by step." },
          { label: "Transaction statuses", href: docs("reference/transaction-statuses"), text: "Every state a transfer can be in." },
          { label: "Run it yourself", href: docs("engineering/running-the-stack"), text: "Start the whole system on your own machine." },
        ]} />
      </Section>
    </Page>
  );
}
