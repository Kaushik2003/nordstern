"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

type Motion = { scan: () => void; toTop: () => void };
const MODULE = "/site/motion.js";

/** Loads the same motion module the landing page uses, then looks for new prints after each route change. */
export function Motion() {
  const path = usePathname();
  useEffect(() => {
    const ready = () => (globalThis as { nsMotion?: Motion }).nsMotion;
    const motion = ready();
    if (motion) {
      if (!location.hash) motion.toTop();
      motion.scan();
      return;
    }
    if (document.querySelector(`script[src="${MODULE}"]`)) return;
    const script = document.createElement("script");
    script.type = "module";
    script.src = MODULE;
    document.head.append(script);
  }, [path]);
  return null;
}
