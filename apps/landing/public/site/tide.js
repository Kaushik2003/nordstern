// The edge between paper and black: dotted ink that thickens into solid black, or thins out of it.
// The waterline shifts as you scroll. Markup: <div class="tide"><canvas></canvas></div>, with `data-down`
// where the black ends. live/build.mjs writes this same file into nordstern.html.
export function mountTide(box) {
  const canvas = box.firstElementChild, c = canvas.getContext('2d'), down = 'down' in box.dataset
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16)
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  let on = false, due = 0
  function draw() {
    due = 0
    const w = Math.ceil(canvas.clientWidth / 2), h = Math.ceil(canvas.clientHeight / 2)
    if (!w || !h) return
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    const im = c.createImageData(w, h), ink = new Uint32Array(im.data.buffer), p = calm.matches ? 0 : scrollY * 0.0045
    for (let y = 0; y < h; y++) {
      const v = (y + 1) / h, row = down ? h - 1 - y : y, sway = 4 * v * (1 - v)
      for (let x = 0; x < w; x++) {
        const d = v ** 1.5 + sway * (0.15 * Math.sin(x * 0.013 + p) + 0.08 * Math.sin(x * 0.041 - p * 1.6))
        if (d > BAYER[(row & 3) * 4 + (x & 3)]) ink[row * w + x] = d < 0.6 && (x * 73 + row * 151) % 97 > 88 ? 0xffd1466b : 0xff000000
      }
    }
    c.putImageData(im, 0, 0)
  }
  const ask = () => { if (on) due ||= requestAnimationFrame(draw) }
  new IntersectionObserver(([e]) => { on = e.isIntersecting; ask() }, { rootMargin: '80px' }).observe(canvas)
  new ResizeObserver(ask).observe(canvas)
  addEventListener('scroll', ask, { passive: true })
}
