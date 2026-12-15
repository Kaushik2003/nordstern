import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pages that had nothing to show yet. Remove a line here when its page comes back.
  async redirects() {
    const to = { "/pricing": "/faq", "/status": "/#tested", "/changelog": "/roadmap", "/blog": "/", "/careers": "/about", "/customers": "/", "/download": "/guides" };
    return Object.entries(to).map(([source, destination]) => ({ source, destination, permanent: false }));
  },
  // The landing page is a static file with its own scripts. Every other page is in app/.
  async rewrites() {
    return {
      beforeFiles: [{ source: "/", destination: "/nordstern.html" }],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
