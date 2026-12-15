import type { Metadata } from "next";
import { Links, Page, Section } from "@/components/page";
import { EXTERNAL, MAILTO, ROUTES } from "@/lib/links";

export const metadata: Metadata = {
  title: "Contact",
  description: "Email the NordStern team about a pilot, a problem or a partnership.",
  alternates: { canonical: ROUTES.contact },
};

export default function ContactPage() {
  return (
    <Page
      title="Tell us about your anchor."
      lead="Your market, your bank, and what you want your customers to be able to do. That is enough to start."
      primary={{ label: "Email the team", href: MAILTO.hello }}
      secondary={{ label: "Apply for a pilot", href: EXTERNAL.register }}
    >
      <Section title="Which address to use">
        <Links items={[
          { label: EXTERNAL.sales, href: MAILTO.sales, text: "Pilots and partnerships." },
          { label: EXTERNAL.support, href: MAILTO.support, text: "Something is broken, or you found a security problem." },
          { label: EXTERNAL.email, href: MAILTO.hello, text: "Everything else." },
          { label: "GitHub", href: EXTERNAL.github, text: "The source code." },
          { label: "@NordsternIN on X", href: EXTERNAL.twitter, text: "Product updates." },
        ]} />
      </Section>
    </Page>
  );
}
