// Brand ink is pitch black. The original page was drawn in green, so this turns every green hex colour
// neutral: dark greens become #000, the rest become a grey of the same lightness. Violet and ivory are untouched.
const HEX = /(?<![&\w])#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])/gi
export const ink = (text) => text.replace(HEX, (all, raw) => {
  const hex = raw.length === 3 ? raw.replace(/./g, '$&$&') : raw
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), spread = max - min
  if (g !== max || spread < 0.012 || (b - r) / spread < -0.8 || b - r > 0.96 * spread) return all
  const light = (max + min) / 2, strong = spread / (max + min) > 0.3
  const v = light < 0.25 || (light < 0.32 && strong) ? 0 : Math.round(light * 255)
  return '#' + v.toString(16).padStart(2, '0').repeat(3) + hex.slice(6)
})
