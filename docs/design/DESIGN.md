# NordStern design

The original landing page is the source of the look. Enhance it; do not replace it.

## Landing page
`apps/landing/public/nordstern.html` is generated. Edit these in `apps/landing/live/`, then run `node live/build.mjs`:
- `base.html`: the original page, untouched.
- `build.mjs`: facts, diagram routes and test record, applied to the base.
- `live.css`, `live.js`: motion.
- `packages/design-system/iso/town.mjs`: the buildings and streets around the hero's service map, drawn with the map's own helpers. The buildings stay ivory so the violet map, and the area marked "Run by NordStern", is seen first. It shows only parts in README.md's architecture. The sign-in screens and website pages show close-ups of the same town (`draw.mjs`); after a change, run `node packages/design-system/sync.mjs` too.

## Look
- Pictures are the product itself: the real app (the hero, `shot` pages) or the isometric service drawings. No statues or classical figures outside the customer avatars (see ART.md).
- Neutral paper `#f2f2f0` (no beige in product screens; ivory `#f8f6ea` stays on the marketing site only), pitch black `#000000`, lavender `#ab9ff2`, violet `#5333bf`. Flat colour. No green anywhere: ink, buttons and "done" states are black (white in dark themes), with greys beside them. Archivo headings, Clear Sans body, monospace for code and references only.
- Isometric service drawings for the product's parts. The dashed line marks what NordStern runs. The bank connects to the business server, never to the Anchor Platform.
- The apps use the same drawings: coins for a purchase, a bank for a sale, and bank to wallet (or Stellar) at the top of a receipt. Words always say the same thing beside them.

## Motion
Sections play themselves while on screen, stop when someone uses them, and each has a pause button. "Reduce motion" and `prefers-reduced-motion` stop everything. The large drawings move on their own where they stand alone (website pages, sign-in): the phone spins as soon as it shows and every 3 seconds after, data runs along the roads and the network's links, the ₹ and the Stellar coin turn. Every large drawing is a close-up of one scene of the whole system, so its roads and neighbours run off the edges. Receipts keep still drawings.

## Not here
Small uppercase labels over headings, numbering that counts nothing, stat strips of sample totals, boxes with a coloured side stripe, arrows on links that stay on the site, purple gradients and glows. The two-box transfer mark: people did not understand it. Say each side's state in words.

## Facts
Test results come from `docs/submission/EVIDENCE.md`. Say what is simulated. Never "production-ready" or a legal conclusion.
