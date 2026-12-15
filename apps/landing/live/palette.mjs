// The original page carried about ninety near-duplicate violets, greys and off-whites. This snaps each hex
// colour to the site's set (docs/design/DESIGN.md): one ivory, one deeper ivory, black, three violets and their tints.
const HEX = /(?<![&\w])#([0-9a-f]{8}|[0-9a-f]{6})(?![\w-])/gi
const pick = (light, steps) => steps.find(([from]) => light >= from)?.[1]
const VIOLET = [[0.975, 'f8f6ea'], [0.955, 'f4f1fd'], [0.9, 'ece8fb'], [0.82, 'd8d0f8'], [0.66, 'ab9ff2'], [0.4, '6b46d1'], [0.2, '45278f'], [0, '000000']]
const NEUTRAL = [[0.93, 'f8f6ea'], [0.88, 'efecdd'], [0.8, 'e0dccd'], [0.62, 'c7c2b0'], [0.5], [0.3, '58554b'], [0.2], [0, '000000']]
export const snap = (text) => text.replace(HEX, (all, raw) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), spread = max - min, light = (max + min) / 2
  if (light === 1 || (spread < 0.01 && light < 0.2)) return all
  const violet = b === max && g === min && spread > (light > 0.88 ? 0.02 : light < 0.5 ? 0.2 : 0.1)
  if (!violet && spread > (b === max ? 0.2 : 0.1)) return all
  const to = pick(light, violet ? VIOLET : NEUTRAL)
  return to ? '#' + to + raw.slice(6) : all
})
