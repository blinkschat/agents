// The crew watches your pointer.
const crew = [...document.querySelectorAll('.crew .face')]
if (crew.length && matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let frame = 0
  addEventListener('pointermove', e => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      for (const face of crew) {
        const r = face.getBoundingClientRect()
        const x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2)
        const d = Math.hypot(x, y) || 1, reach = Math.min(1, d / r.width) * 3
        face.style.setProperty('--x', `${x / d * reach}px`)
        face.style.setProperty('--y', `${y / d * reach}px`)
      }
    })
  }, { passive: true })
}
