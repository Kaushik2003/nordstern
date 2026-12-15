import type { Metadata } from "next";
import { Links, Page, Section } from "@/components/page";
import { ROUTES, STELLAR, docs } from "@/lib/links";

export const metadata: Metadata = {
  title: "Guides",
  description: "Where to start in the NordStern documentation, by what you are trying to do.",
  alternates: { canonical: ROUTES.guides },
};

export default function GuidesPage() {
  return (
    <Page

      title="Start with what you need to do."
      lead="All of these open in the documentation."
      primary={{ label: "Open the documentation", href: docs() }}
    >
      <Section>
        <div className="shelves">
          <div>
            <h2>Understand it</h2>
            <Links items={[
              { label: "What an anchor is", href: docs("getting-started/concepts"), text: "Deposits, withdrawals and the words used for them." },
            { label: "Your first anchor", href: docs("engineering/first-anchor-walkthrough"), text: "From nothing to a working deposit on testnet." },
            { label: "Compliance notes", href: docs("getting-started/compliance"), text: "What we know, and what needs your lawyer." },
              ]} />
          </div>
          <div>
            <h2>Run it day to day</h2>
            <Links items={[
              { label: "The operator console", href: docs("operator/dashboard"), text: "Follow transfers and handle the ones that need a person." },
            { label: "Pricing and fees", href: docs("operator/pricing-and-fees"), text: "Set your rate and your limits." },
            { label: "Transaction statuses", href: docs("reference/transaction-statuses"), text: "What each state means and what happens next." },
              ]} />
          </div>
          <div>
            <h2>Build on it</h2>
            <Links items={[
              { label: "Run the whole system", href: docs("engineering/running-the-stack"), text: "Start every service on your own machine." },
            { label: "Provider connections", href: docs("developers/adapters"), text: "How payments, payouts and identity plug in." },
            { label: "Hosted deposits and withdrawals", href: STELLAR.sep(24), text: "SEP-24, the Stellar standard behind the payment pages." },
              ]} />
          </div>
        </div>
      </Section>
    </Page>
  );
}
