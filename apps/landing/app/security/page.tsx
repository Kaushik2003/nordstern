import type { Metadata } from "next";
import { Links, Page, Section } from "@/components/page";
import { EXTERNAL, MAILTO, ROUTES, docs } from "@/lib/links";

export const metadata: Metadata = {
  title: "Security",
  description: "How NordStern protects keys, transfers and records, and what has not been done yet.",
  alternates: { canonical: ROUTES.security },
};

export default function SecurityPage() {
  return (
    <Page
      drawing="bank"
      title="How money and keys are protected."
      lead="What the software does today, and what still has to happen before real money goes through it."
      primary={{ label: "Read the security model", href: docs("getting-started/security-model") }}
      secondary={{ label: "Report a problem", href: MAILTO.support }}
    >
      <Section title="What is done, and what is not">
        <div className="split facts">
          <div>
            <h3>Working today</h3>
            <ul>
              <li><b>Customers keep their keys</b><span>They approve payments in their own wallet. NordStern never sees the key.</span></li>
              <li><b>Provider keys stay out of the database</b><span>Payment credentials go to a secrets manager. The database only records that they exist.</span></li>
              <li><b>An unclear payout is not repeated</b><span>If a payout times out, we ask the provider what happened before doing anything else.</span></li>
              <li><b>Provider messages are checked</b><span>A payment or identity update must carry a valid signature, or it is ignored.</span></li>
              <li><b>Held payments need a person</b><span>Releasing one takes an owner or admin, a reason and a note. The decision and its record are saved together.</span></li>
              <li><b>Actions are written down</b><span>The operator console keeps a running log of who did what.</span></li>
            </ul>
          </div>
          <div>
            <h3>Not done yet</h3>
            <ul>
              <li><b>Outside audit</b><span>Nobody independent has reviewed the code, or the contracts behind passkey wallets.</span></li>
              <li><b>Sanctions screening</b><span>Not built. An anchor needs its own screening before it serves real customers.</span></li>
              <li><b>Reports to FIU-IND</b><span>The console can mark a report as filed. It does not send anything to the regulator.</span></li>
              <li><b>Live money</b><span>Everything has run on testnet, with simulated bank transfers.</span></li>
            </ul>
          </div>
        </div>
      </Section>
      <Section title="Reference">
        <Links items={[
          { label: "Security model", href: docs("getting-started/security-model"), text: "What we protect, and against whom." },
          { label: "Secrets", href: docs("engineering/secrets"), text: "Where keys are stored and how they are replaced." },
          { label: "Test log", href: EXTERNAL.evidence, text: "What was run, and what it printed." },
        ]} />
      </Section>
    </Page>
  );
}
