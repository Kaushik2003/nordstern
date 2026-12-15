import type { Metadata } from "next";
import { Links, Page, Section } from "@/components/page";
import { ROUTES, docs } from "@/lib/links";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <Page title="There is no page here." lead="The address may be mistyped, or the page has moved." primary={{ label: "Go to the home page", href: "/" }}>
      <Section title="Or try one of these">
        <Links items={[
          { label: "Follow a deposit", href: "/#network", text: "How rupees become tokens, step by step." },
          { label: "Documentation", href: docs(), text: "Guides and reference." },
          { label: "Contact", href: ROUTES.contact, text: "Tell us what you were looking for." },
        ]} />
      </Section>
    </Page>
  );
}
