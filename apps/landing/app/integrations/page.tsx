import type { Metadata } from "next";
import { Page, Rows, Section } from "@/components/page";
import { ROUTES, STELLAR, docs } from "@/lib/links";

export const metadata: Metadata = {
  title: "Integrations",
  description: "Every provider NordStern connects to, what it does, and how far each connection has been tested.",
  alternates: { canonical: ROUTES.integrations },
};

export default function IntegrationsPage() {
  return (
    <Page

      title="Who each anchor connects to."
      lead="Banks and identity providers on one side, Stellar wallets on the other. You use your own provider accounts, and you can change them later."
      primary={{ label: "Contact the team", href: ROUTES.contact }}
      secondary={{ label: "How connections work", href: docs("developers/adapters") }}
    >
      <Section title="Rupees and identity" lead="By default a testnet anchor uses labelled mocks for these.">
        <Rows items={[
          { name: "Razorpay", text: "Collects the customer’s UPI payment for a deposit.", end: "Built, not run live" },
          { name: "UPI link and QR", text: "Opens the customer’s UPI app. It does not yet confirm that the money arrived.", end: "Built" },
          { name: "Cashfree Payouts", text: "Sends rupees to the customer’s bank for a withdrawal.", end: "Built, not run live" },
          { name: "Didit", text: "Checks an ID document and a selfie.", end: "Built" },
          { name: "Surepass", text: "Checks a PAN number, in place of Didit.", end: "Built, not run live" },
          { name: "CoinGecko and CoinMarketCap", text: "Supply the market rate your price starts from.", end: "Built" },
        ]} />
      </Section>
      <Section title="Stellar">
        <Rows items={[
          { name: "Stellar wallets", text: "A wallet that supports hosted deposits and withdrawals can open your anchor’s page. So far we have tested this with scripts, not with each wallet.", end: <a href={STELLAR.sep(24)}>SEP-24</a> },
          { name: "Reflector", text: "An independent price on Stellar. It warns you when your own rate drifts, and never sets your price.", end: "Tested with real prices" },
          { name: "Smart Account Kit", text: "Passkey wallets for customers who do not have a Stellar wallet.", end: "Tested on testnet" },
          { name: "Gaian", text: "Lets a customer pay a QR code abroad with USDC.", end: "Tested in its sandbox" },
        ]} />
      </Section>
      <Section title="Your own product">
        <Rows items={[
          { name: "NordStern SDK", text: "Find anchors, compare their quotes, and start and follow a transfer from your own app. It will not pay for a withdrawal when the server leaves out details it needs, and today’s server does.", end: <a href="/#developers">Try it</a> },
        ]} />
      </Section>
    </Page>
  );
}
