'use client';

import { useEffect, useId, useRef, useState } from 'react';

/**
 * Renders a Mermaid diagram, themed to match the NordStern palette and
 * re-rendered whenever the site toggles between light and dark.
 */
export function Mermaid({ chart }: { chart: string }) {
  const id = useId().replace(/[:]/g, '');
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState('');
  const [isDark, setIsDark] = useState(false);

  // Track the Fumadocs `.dark` class on <html>.
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setIsDark(root.classList.contains('dark'));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function render() {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'loose',
        fontFamily: 'inherit',
        theme: 'base',
        themeVariables: isDark
          ? {
              background: 'transparent',
              primaryColor: '#141414',
              primaryBorderColor: '#c9bff7',
              primaryTextColor: '#eeeeee',
              lineColor: '#a9a9a9',
              secondaryColor: '#262626',
              tertiaryColor: '#141414',
              noteBkgColor: '#262626',
              noteTextColor: '#eeeeee',
              noteBorderColor: '#c9bff7',
              actorBkg: '#141414',
              actorBorder: '#c9bff7',
              actorTextColor: '#eeeeee',
            }
          : {
              background: 'transparent',
              primaryColor: '#ece8fb',
              primaryBorderColor: '#45278f',
              primaryTextColor: '#000000',
              lineColor: '#565656',
              secondaryColor: '#dedede',
              tertiaryColor: '#f8f6ea',
              noteBkgColor: '#f8f6ea',
              noteTextColor: '#000000',
              noteBorderColor: '#bfbfbf',
              actorBkg: '#ece8fb',
              actorBorder: '#45278f',
              actorTextColor: '#000000',
            },
      });

      try {
        const { svg } = await mermaid.render(`mmd-${id}`, chart);
        if (!cancelled) setSvg(svg);
      } catch {
        if (!cancelled) setSvg('');
      }
    }

    render();
    return () => {
      cancelled = true;
    };
  }, [chart, id, isDark]);

  if (!svg) {
    return (
      <pre className="my-4 overflow-x-auto rounded-lg border border-fd-border bg-fd-card p-4 text-sm text-fd-muted-foreground">
        {chart}
      </pre>
    );
  }

  return (
    <div
      ref={containerRef}
      className="my-6 flex justify-center overflow-x-auto rounded-xl border border-fd-border bg-fd-card/40 p-4 [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
