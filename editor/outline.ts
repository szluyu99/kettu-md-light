type Entry = { row: HTMLButtonElement; el: Element }
import { $, button, t } from './ui.js'

let entries: Entry[] = [],
  active: Entry | null = null,
  frame: number,
  timer: number,
  jumpTimer: number
const visible = () => !$('drawer').hidden && !$('toc').hidden

function setActive(entry: Entry) {
  if (entry === active) return
  active?.row.removeAttribute('aria-current')
  active = entry
  active.row.setAttribute('aria-current', 'location')
  const pane = $('drawer'),
    rect = active.row.getBoundingClientRect()
  if (
    rect.top < pane.getBoundingClientRect().top + 52 ||
    rect.bottom > pane.getBoundingClientRect().bottom
  )
    pane.scrollTop += rect.top - pane.getBoundingClientRect().top - pane.clientHeight * 0.45
}

function sync() {
  if (!visible() || !entries.length) return
  const page = $('page')
  const y = page.getBoundingClientRect().top + Math.min(page.clientHeight * 0.25, 80)
  let current = entries[0]
  for (const entry of entries) {
    if (entry.el.getBoundingClientRect().top > y) break
    current = entry
  }
  if (page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2)
    current = entries[entries.length - 1]
  setActive(current)
}
function schedule() {
  cancelAnimationFrame(frame)
  if (visible()) frame = requestAnimationFrame(sync)
}
$('page').addEventListener('scroll', schedule, { passive: true })
window.addEventListener('resize', schedule)

export function refreshOutline(close: () => void) {
  clearTimeout(timer)
  const toc = $('toc')
  const headings = Array.from($('article').querySelectorAll('h1,h2,h3,h4,h5,h6'))
  $('outline').hidden = !headings.length && !visible()
  if (!visible()) return
  active = null
  const base = headings.reduce((min, el) => Math.min(min, Number(el.tagName[1])), 6)
  entries = headings.map((el, index) => {
    const row = button(el.textContent?.trim() || t('未命名标题', 'Untitled'), () => {
      setActive(entries[index])
      if (matchMedia('(max-width:710px)').matches) close()
      // Short documents cannot scroll. Still acknowledge the heading choice.
      if (CSS.highlights) {
        const target = document.createRange()
        target.selectNodeContents(el)
        CSS.highlights.set('tocTarget', new Highlight(target))
        clearTimeout(jumpTimer)
        jumpTimer = setTimeout(() => CSS.highlights.delete('tocTarget'), 1500)
      }
      el.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth',
      })
    })
    row.style.paddingLeft = 0.65 + (Number(el.tagName[1]) - base) * 0.86 + 'em'
    return { el, row }
  })
  toc.replaceChildren(...entries.map((entry) => entry.row))
  if (!entries.length) toc.textContent = t('还没有标题', 'No headings yet')
  schedule()
}
export function outlineChanged(close: () => void) {
  clearTimeout(timer)
  timer = setTimeout(() => refreshOutline(close), 160)
}
