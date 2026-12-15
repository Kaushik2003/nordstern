import type { Metadata } from "next";
import { Close, Page, Section } from "@/components/page";
import { ROUTES, docs } from "@/lib/links";

const PHASES = [
  { name: "One anchor on testnet", state: "Working", text: "A deposit puts tokens in a wallet. A withdrawal is matched and paid out through a simulated bank." },
  { name: "Real providers", state: "Built, not run live", text: "Connections to Razorpay, Cashfree and Didit exist. They still have to be run with live accounts." },
  { name: "The operator console", state: "Built, still being tested", text: "Transfers, customers, pricing, treasury and records. Some settings are saved but not applied yet, and the console marks them." },
  { name: "Many anchors", state: "Built, not proven", text: "A business applies, is reviewed and gets its own anchor. The full path has not been run from start to finish." },
  { name: "Real money", state: "Not started", text: "Mainnet, an outside security review, a bank, and a legal position confirmed by qualified advisers." },
];

export const metadata: Metadata = {
  title: "Roadmap",
  description: "What NordStern has finished, what is being tested, and what has not started.",
  alternates: { canonical: ROUTES.roadmap },
};

export default function RoadmapPage() {
  return (
    <Page
      title="From one anchor on testnet to many with real money."
      lead="Each step relies on the one before it. There are no dates, because the later steps depend on banks, licences and legal advice."
      primary={{ label: "Read the full plan", href: docs("getting-started/roadmap") }}
      secondary={{ label: "See what is tested", href: "/#tested" }}
      drawing="map"
    >
      <Section title="Where each step stands">
        <ol className="phases">
          {PHASES.map((p) => (
            <li key={p.name}>
              <div><h3>{p.name}</h3><p>{p.state}</p></div>
              <p>{p.text}</p>
            </li>
          ))}
        </ol>
      </Section>
      <Close title="Want to be one of the first?" secondary={{ label: "Contact the team", href: ROUTES.contact }} />
    </Page>
  );
}
