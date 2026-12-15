"use client";

import { useEffect, useRef, useState } from "react";
import { HEADER } from "@/lib/nav";
import { EXTERNAL } from "@/lib/links";

/** The header from nordstern.html, for every other page. */
export function Header() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [open]);

  return (
    <header className="top">
      {/* A full load on purpose: the landing page is a static file outside the router. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <a className="brand" href="/"><img src="/site/mark.png" alt="" width={30} height={30} />NordStern</a>
      <button ref={button} className="menu" aria-controls="nav" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Close" : "Menu"}
      </button>
      <nav id="nav" aria-label="Main" className={open ? "open" : undefined} onClick={() => setOpen(false)}>
        {HEADER.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}
      </nav>
      <a className="btn" href={EXTERNAL.register}>Apply for a pilot<span aria-hidden="true">↗</span></a>
    </header>
  );
}
