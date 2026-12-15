import type { Metadata } from "next";
import { Links, Page, Rows, Section } from "@/components/page";
import { EXTERNAL, ROUTES, docs } from "@/lib/links";

export const metadata: Metadata = {
  title: "Architecture",
  description: "What runs for each NordStern anchor, what all anchors share, and the rules the system follows.",
  alternates: { canonical: ROUTES.architecture },
};

export default function ArchitecturePage() {
  return (
    <Page
      drawing="server"
      title="One private set of servers for every anchor."
      lead="Each anchor gets its own database, keys and apps. A small shared layer creates them, finds them and sends customers to them."
      primary={{ label: "Read the architecture docs", href: docs("engineering/architecture") }}
      secondary={{ label: "View the source", href: EXTERNAL.github }}
    >
      <Section title="What is yours, and what is shared">
        <div className="estate">
          <div className="own">
            <h3>Created for each anchor</h3>
            <ul>
              <li><b>Anchor Platform</b><span>Stellar’s own server. It speaks to wallets and watches the network.</span></li>
              <li><b>Business server</b><span>Your rates, limits, approvals and payouts.</span></li>
              <li><b>Customer app</b><span>Where people buy, sell and follow a transfer.</span></li>
              <li><b>Operator console</b><span>Where your team handles the day’s transfers.</span></li>
              <li><b>Database and keys</b><span>Separate for every anchor.</span></li>
            </ul>
          </div>
          <div className="shared">
            <h3>Shared by all anchors</h3>
            <ul>
              <li><b>Founder and admin consoles</b><span>Applications, review and launch.</span></li>
              <li><b>Control plane</b><span>Creates the servers, keys and database for a new anchor.</span></li>
              <li><b>Aggregator</b><span>Lists anchors and compares their quotes for wallets and apps.</span></li>
              <li><b>Customer identity</b><span>One sign-in and one identity check.</span></li>
            </ul>
          </div>
        </div>
      </Section>
      <Section tone="paper" title="Rules the system follows">
        <Rows items={[
          { name: "Stellar’s server owns the protocol", text: "We never rewrite the parts Stellar already maintains. Our code only makes the decisions that belong to a business." },
          { name: "Providers can be replaced", text: "Payments, payouts, identity and rates each sit behind an interface with a labelled mock. Changing a provider does not change the transfer." },
          { name: "A transfer is a stored record", text: "It moves forward when something is confirmed. Closing the page or restarting a server does not lose it." },
          { name: "An unclear payout is never sent twice", text: "If a provider does not answer, we ask it what happened before doing anything else." },
          { name: "Testnet unless someone decides otherwise", text: "Real money needs a deliberate change of settings and a review." },
        ]} />
      </Section>
      <Section title="Reference">
        <Links items={[
          { label: "Architecture overview", href: docs("engineering/architecture-overview"), text: "Services, ports and how data moves." },
          { label: "Control plane", href: docs("engineering/control-plane"), text: "How a new anchor is created." },
          { label: "Several anchors at once", href: docs("engineering/multi-tenancy"), text: "How they are kept apart." },
          { label: "Ports and services", href: docs("engineering/ports-and-services"), text: "Every service and where it listens." },
        ]} />
      </Section>
    </Page>
  );
}
