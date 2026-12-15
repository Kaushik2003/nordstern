// Movement shared by every page: eased wheel scrolling, the tide, and drift.
// There is deliberately no fade-in on scroll: sections are there when you arrive. Nothing here runs
// for visitors who ask for reduced motion, and nothing is hidden unless this file has loaded.
import Lenis from './vendor/lenis.js'
import { mountTide } from './tide.js'

const still = matchMedia('(prefers-reduced-motion: reduce)')
const mouse = matchMedia('(hover: hover) and (pointer: fine)')

export const lenis = !still.matches && mouse.matches
  ? new Lenis({ autoRaf: true, lerp: 0.11, anchors: { offset: -64 }, allowNestedScroll: true })
  : null

export function glide(top) {
  if (lenis) lenis.scrollTo(top, { duration: 1.2, easing: (t) => 1 - (1 - t) ** 4 })
  else scrollTo({ top, behavior: still.matches ? 'auto' : 'smooth' })
}

// Drift: an element moves a little slower or faster than the page it sits on.
const drifting = new Map()
let raf = 0
function drift() {
  raf = 0
  let busy = false
  for (const [el, d] of drifting) {
    if (!el.isConnected) { drifting.delete(el); continue }
    if (!d.seen) continue
    const box = d.host.getBoundingClientRect()
    const goal = (d.from === 'top' ? Math.max(0, -box.top + 64) : box.top + box.height / 2 - innerHeight / 2) * d.rate
    d.y = d.y === null ? goal : d.y + (goal - d.y) * 0.14
    if (Math.abs(goal - d.y) > 0.1) busy = true
    el.style.translate = `0 ${d.y.toFixed(2)}px`
  }
  if (busy) raf = requestAnimationFrame(drift)
}
const wake = () => { if (drifting.size && !raf) raf = requestAnimationFrame(drift) }
const watch = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) for (const d of drifting.values()) if (d.host === target) d.seen = isIntersecting
  wake()
}, { rootMargin: '20% 0px' })
addEventListener('scroll', wake, { passive: true })
addEventListener('resize', wake)

/** Find the tide and drifting parts. Safe to call again after the page changes. */
export function scan() {
  document.documentElement.classList.add('js')
  document.querySelectorAll('.tide:not([data-done])').forEach((t) => { t.dataset.done = ''; mountTide(t) })
  if (still.matches) return
  if (innerWidth <= 740) return
  document.querySelectorAll('[data-drift]').forEach((el) => {
    if (drifting.has(el)) return
    const [rate, from] = el.dataset.drift.split(' ')
    const host = el.closest('section')
    drifting.set(el, { rate: Number(rate), from, host, y: null, seen: false })
    watch.observe(host)
  })
}
scan()
globalThis.nsMotion = { scan, glide, toTop: () => lenis?.scrollTo(0, { immediate: true }) }
