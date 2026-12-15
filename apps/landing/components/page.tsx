import { Children, isValidElement, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Header } from "@/components/menu";
import { EXTERNAL, isExternal } from "@/lib/links";
import { FOOTER, type NavLink } from "@/lib/nav";

export const DEEP_VIOLET = { bank: "#45278f", blank: "#afafaf" };

/** Off-site, mail and landing-page links load in full. Everything else goes through the router. */
export function To({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return isExternal(href) || href === "/" || href.startsWith("/#")
    ? <a href={href} className={className}>{children}</a>
    : <Link href={href} className={className}>{children}</Link>;
}

/** Close-ups of one isometric drawing of the whole system (bank, NordStern's servers, Stellar, wallets), so each page
 * reads as zoomed in on the same connected architecture: the servers for architecture, the bank for where money is held,
 * the wallet for the people who use it, and the whole map for what is ahead. Written by packages/design-system/sync.mjs. */
type Drawing = "bank" | "server" | "wallet" | "map";

/** Header, footer and opening of a page. Pages that are only text leave the picture out. `shot` is a real screen of the app. */
export function Page({ drawing, shot, title, lead, primary, secondary, children }: {
  drawing?: Drawing; shot?: { src: string; height: number; alt: string }; title: string; lead?: ReactNode; primary?: NavLink; secondary?: NavLink; children?: ReactNode;
}) {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <Header />
      <main id="main" tabIndex={-1}>
        <section className={drawing ? `opening with-drawing drawing-${drawing}` : shot ? "opening with-shot" : "opening"}>
          <div className="wrap">
            <div>
              <h1>{title}</h1>
              {lead ? <p className="lead">{lead}</p> : null}
              {primary || secondary ? (
                <div className="actions">
                  {primary ? <To className="btn big" href={primary.href}>{primary.label}</To> : null}
                  {secondary ? <To className="btn big quiet" href={secondary.href}>{secondary.label}</To> : null}
                </div>
              ) : null}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {drawing ? <div className="drawing"><img src={`/site/iso/${drawing}.svg`} alt="" /></div> : null}
            {shot ? <div className="shot"><Image src={shot.src} width={390} height={shot.height} sizes="390px" alt={shot.alt} priority /></div> : null}
          </div>
        </section>
        {children}
      </main>
      <Footer />
    </>
  );
}

export function Section({ title, lead, tone, children }: { title?: string; lead?: ReactNode; tone?: "paper"; children: ReactNode }) {
  return (
    <section className={tone === "paper" ? "part paper" : "part"}>
      <div className="wrap">
        {title ? <div className="head"><h2>{title}</h2>{lead ? <p>{lead}</p> : null}</div> : null}
        {children}
      </div>
    </section>
  );
}

/** Ruled rows: a name, what it means, and where it stands or where to read more. */
export function Rows({ items }: { items: { name: ReactNode; text: ReactNode; end?: ReactNode }[] }) {
  return (
    <dl className="rows">
      {items.map((r, i) => (
        <div key={i}><dt>{r.name}</dt><dd>{r.text}</dd>{r.end ? <dd className="end">{r.end}</dd> : null}</div>
      ))}
    </dl>
  );
}

/** Short facts side by side, for three or four things of equal weight. */
export function Columns({ items }: { items: { name: ReactNode; text: ReactNode; end?: ReactNode }[] }) {
  return (
    <dl className={`columns of-${items.length}`}>
      {items.map((r, i) => <div key={i}><dt>{r.name}</dt><dd>{r.text}</dd>{r.end ? <dd className="end">{r.end}</dd> : null}</div>)}
    </dl>
  );
}

/** A list of places to go next. The whole row is the link. */
export function Links({ items }: { items: { label: string; href: string; text: string }[] }) {
  return (
    <ul className="rows go">
      {items.map((l) => <li key={l.href + l.label}><To href={l.href}><b>{l.label}</b><span>{l.text}</span></To></li>)}
    </ul>
  );
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Long text with a contents list built from its h2 headings. */
export function Prose({ children }: { children: ReactNode }) {
  const parts = Children.toArray(children).map((node) =>
    isValidElement<{ children?: ReactNode }>(node) && node.type === "h2" && typeof node.props.children === "string" ? node.props.children : node);
  const headings = parts.filter((p): p is string => typeof p === "string" && p.trim() !== "");
  return (
    <section className="part paper">
      <div className="wrap reading-page">
        <nav aria-label="On this page"><ul>{headings.map((h) => <li key={h}><a href={`#${slug(h)}`}>{h}</a></li>)}</ul></nav>
        <article>{parts.map((p) => (typeof p === "string" ? (p.trim() ? <h2 key={p} id={slug(p)}>{p}</h2> : null) : p))}</article>
      </div>
    </section>
  );
}

export function Close({ title, primary = { label: "Apply for a pilot", href: EXTERNAL.register }, secondary }: { title: string; primary?: NavLink; secondary?: NavLink }) {
  return (
    <section className="ending">
      <div className="wrap">
        <h2>{title}</h2>
        <div className="actions">
          <To className="btn big" href={primary.href}>{primary.label}</To>
          {secondary ? <To className="btn big quiet" href={secondary.href}>{secondary.label}</To> : null}
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <>
      <div className="tide" aria-hidden="true"><canvas /></div>
      <footer>
        <div className="wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <p className="wordmark">NordStern<img src="/site/mark-dark.png" alt="" /></p>
          <nav aria-label="Footer">
            {FOOTER.map((c) => (
              <div key={c.title}><h2>{c.title}</h2><ul>{c.links.map((l) => <li key={l.label}><To href={l.href}>{l.label}</To></li>)}</ul></div>
            ))}
          </nav>
          <p className="fine">Motion by Lenis. Map outlines from Natural Earth.</p>
        </div>
      </footer>
    </>
  );
}
