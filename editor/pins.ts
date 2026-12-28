import type { Anchor, Note } from './protocol.js'
type Target = Anchor & { uid?: string }
type Pin = { el: HTMLButtonElement; note: Note; index: number; range: Range }
type Open = (note: Note) => void
type Move = (note: Note, anchor: Anchor) => void
type Drag = { el: HTMLButtonElement; x: number; y: number; moved: boolean; target?: Element | null }
import { $, button, t, toast } from './ui.js'

const page = $('page')
const layer = $('pins')
const peek = $('pinPeek')
const panel = $('commentPop')
const root = () => $('article').querySelector('.ProseMirror')
const blockOf = (node?: Node) =>
  (node instanceof Element ? node : node?.parentElement)?.closest(
    'p,h1,h2,h3,h4,h5,h6,pre,li,td,th',
  )
let pins: Pin[] = [],
  selected: { note: Target; range: Range | null } | null = null,
  frame: number,
  timer: number,
  dragging: Drag | null = null

// Build one text index for the page. Locate a repeated quote only if its context disambiguates it.
function locator() {
  const article = root()
  if (!article) return () => null
  const hay = article.textContent ?? ''
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
  const pieces: { node: Text; end: number }[] = []
  for (let node = walker.nextNode(), offset = 0; node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue
    offset += node.length
    if (node.length) pieces.push({ node, end: offset })
  }
  return (note: Target) => {
    let start = hay.indexOf(note.quote)
    if (start < 0) return null
    if (hay.indexOf(note.quote, start + 1) >= 0) {
      const key = note.before + note.quote + note.after
      const i = hay.indexOf(key)
      if (i < 0 || hay.indexOf(key, i + 1) >= 0) return null
      start = i + note.before.length
    }
    const end = start + note.quote.length
    const a = pieces.find((part) => part.end > start),
      b = pieces.find((part) => part.end >= end)
    if (!a || !b) return null
    const range = document.createRange()
    range.setStart(a.node, a.node.length + start - a.end)
    range.setEnd(b.node, b.node.length + end - b.end)
    return range
  }
}
function highlight(range?: Range | null) {
  if (!CSS.highlights) return
  if (range) CSS.highlights.set('commentTarget', new Highlight(range))
  else CSS.highlights.delete('commentTarget')
}
function hidePeek() {
  clearTimeout(timer)
  peek.hidden = true
  highlight(selected?.range)
}
function preview(pin: Pin) {
  hidePeek()
  if (dragging || !panel.hidden) return
  highlight(pin.range)
  timer = setTimeout(() => {
    if (!pin.el.isConnected) return
    const r = pin.el.getBoundingClientRect()
    const title = document.createElement('strong')
    title.textContent = t('评论', 'Comment') + ' ' + pin.index
    const text = document.createElement('p')
    text.textContent = pin.note.body
    peek.replaceChildren(title, text)
    if (pin.note.replies?.length) {
      const count = document.createElement('small')
      count.textContent = pin.note.replies.length + t(' 条回复', ' replies')
      peek.append(count)
    }
    peek.hidden = false
    peek.style.left = Math.max(6, r.left - peek.offsetWidth - 8) + 'px'
    peek.style.top = Math.max(6, Math.min(innerHeight - peek.offsetHeight - 8, r.top - 5)) + 'px'
  }, 210)
}
function dropAnchor(el?: Element | null) {
  const article = root()
  if (!el || !article?.contains(el)) return null
  const text = el.textContent ?? '',
    quote = text.trim().slice(0, 1800)
  if (!quote) return null
  const until = document.createRange()
  until.selectNodeContents(article)
  until.setEndBefore(el)
  const start = until.toString().length + text.indexOf(quote)
  const full = article.textContent ?? ''
  return {
    quote,
    before: full.slice(Math.max(0, start - 28), start),
    after: full.slice(start + quote.length, start + quote.length + 28),
  }
}
function bind(pin: Pin, open: Open, move: Move) {
  const { el, note } = pin
  el.onpointerenter = () => preview(pin)
  el.onpointerleave = hidePeek
  el.onfocus = () => {
    if (el.matches(':focus-visible')) preview(pin)
  }
  el.onblur = hidePeek
  el.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return
    hidePeek()
    el.setPointerCapture(e.pointerId)
    dragging = { el, x: e.clientX, y: e.clientY, moved: false }
  }
  el.onpointermove = (e) => {
    if (dragging?.el !== el) return
    const dx = e.clientX - dragging.x,
      dy = e.clientY - dragging.y
    if (!dragging.moved && Math.hypot(dx, dy) < 7) return
    dragging.moved = true
    el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'
    el.classList.add('moving')
    const block = blockOf(
      document.elementsFromPoint(e.clientX, e.clientY).find((n) => root()?.contains(n)),
    )
    dragging.target = block
    if (block) {
      const r = document.createRange()
      r.selectNodeContents(block)
      highlight(r)
    } else highlight(null)
  }
  const finish = (e: PointerEvent) => {
    if (dragging?.el !== el) return
    const { moved, target } = dragging
    dragging = null
    el.classList.remove('moving')
    el.style.transform = ''
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    highlight(selected?.range)
    if (e.type !== 'pointerup') return
    if (!moved) open(note)
    else {
      const anchor = dropAnchor(target)
      if (anchor) move(note, anchor)
      else toast(t('拖到一段正文可移动评论。', 'Drop on a paragraph to move the comment.'))
    }
  }
  el.onpointerup = finish
  el.onpointercancel = finish
  el.onlostpointercapture = finish
  el.onclick = (e) => {
    if (!e.detail) open(note)
  }
}
export function showPins(notes: Note[], open: Open, move: Move) {
  hidePeek()
  dragging = null
  const locate = locator()
  const ranges: Range[] = []
  pins = []
  notes.forEach((note, i) => {
    if (note.done) return
    const range = locate(note)
    if (!range) return
    const index = i + 1
    const el = button(String(index), () => {}, 'pin')
    el.setAttribute('aria-label', t('评论 ', 'Comment ') + index + ' · ' + note.quote.slice(0, 40))
    el.setAttribute('aria-expanded', String(selected?.note.uid === note.uid))
    const pin = { el, note, index, range }
    pins.push(pin)
    ranges.push(range)
    bind(pin, open, move)
  })
  layer.replaceChildren(...pins.map((p) => p.el))
  if (CSS.highlights) CSS.highlights.set('notes', new Highlight(...ranges))
  layout()
}

function layout() {
  const article = root()
  if (page.hidden || !article) return
  const bounds = page.getBoundingClientRect()
  const origin = bounds.top - page.scrollTop
  const right = article.getBoundingClientRect().right - bounds.left
  const x = Math.min(
    page.clientWidth - 27,
    right + Math.max(4, Math.min(22, page.clientWidth - right - 28)),
  )
  const byTop = pins
    .map((pin) => {
      const block = blockOf(pin.range.startContainer)
      return { pin, top: (block || pin.range).getBoundingClientRect().top - origin + 3 }
    })
    .sort((a, b) => a.top - b.top)
  let bottom = 0
  for (const { pin, top } of byTop) {
    const y = Math.max(bottom, top)
    pin.el.style.top = y + 'px'
    pin.el.style.left = x + 'px'
    bottom = y + 26
  }
  if (selected && !panel.hidden) {
    const block = blockOf(selected.range?.endContainer)
    const y = block ? block.getBoundingClientRect().bottom - origin + 9 : page.scrollTop + 26
    panel.style.top = Math.max(y, 8) + 'px'
    panel.style.left = Math.max(7, right - panel.offsetWidth) + 'px'
  }
}
export function positionThread(note: Target | null, reveal = true) {
  hidePeek()
  selected = note ? { note, range: locator()(note) } : null
  highlight(selected?.range)
  for (const pin of pins) pin.el.setAttribute('aria-expanded', String(pin.note.uid === note?.uid))
  if (!note || !selected) return
  layout()
  if (!reveal) return
  const adj = panel.getBoundingClientRect(),
    bounds = page.getBoundingClientRect()
  const top = selected.range?.getBoundingClientRect().top ?? adj.top
  if (adj.bottom > bounds.bottom - 16 || top < bounds.top)
    page.scrollTop += Math.max(adj.bottom - bounds.bottom + 20, top - bounds.top - 50)
  if (!selected.range)
    toast(
      t(
        '原文已变化，可在评论列表中重新定位。',
        'This text changed. Reattach it from the comments list.',
      ),
    )
}
function reflow() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(layout)
}
new ResizeObserver(reflow).observe($('article'))
window.addEventListener('resize', reflow)
page.addEventListener(
  'scroll',
  () => {
    if (!peek.hidden) hidePeek()
  },
  { passive: true },
)
