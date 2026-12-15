import type { Metadata } from "next";
import { Columns, Page, Section } from "@/components/page";
import { ROUTES } from "@/lib/links";

export const metadata: Metadata = {
  title: "About",
  description: "NordStern runs the software behind a Stellar anchor, so a business in India can open one without building it.",
  alternates: { canonical: ROUTES.about },
};

export default function AboutPage() {
  return (
    <Page
      drawing="wallet"
      title="We run the part every anchor has to build."
      lead="An anchor turns rupees into tokens on Stellar and back. Each one needs the same servers, identity checks, bank connections and records. We build that once and run it for the businesses that need it."
      primary={{ label: "Contact the team", href: ROUTES.contact }}
      secondary={{ label: "Follow a deposit", href: "/#network" }}
    >
      <Section title="Who brings what">
        <div className="split">
          <div>
            <h3>You bring</h3>
            <ul>
              <li>A bank account and the relationship behind it</li>
              <li>The money that backs each deposit</li>
              <li>Your licences and your own legal advice</li>
              <li>The decisions: who you serve, your limits, what you approve</li>
            </ul>
          </div>
          <div>
            <h3>NordStern runs</h3>
            <ul>
              <li>The Stellar servers that wallets talk to</li>
              <li>The app and payment pages your customers see</li>
              <li>The console your team works in</li>
              <li>The connections to payment and identity providers</li>
            </ul>
          </div>
        </div>
      </Section>
      <Section tone="paper" title="How we work">
        <Columns items={[
          { name: "Finish one transfer first", text: "A deposit that goes all the way from a bank payment to a wallet is worth more than ten screens that stop halfway." },
          { name: "Customers keep their keys", text: "They use their own wallet and sign there. We never ask for a key." },
          { name: "Say what is simulated", text: "The pilot runs on Stellar’s test network, so no real money moves yet, and the screens say so." },
        ]} />
      </Section>
    </Page>
  );
}
