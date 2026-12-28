import type { Position, OpenFile } from './protocol.js'
type Reader = { dom: HTMLElement }
import { $, ask, t } from './ui.js'

const page = $('page')
let blocks: Element[] = [],
  hashes: number[] = [],
  saveTimer: number,
  clearTimer: number,
  version: string | null = null

// Keep short fingerprints of rendered blocks, never a second copy of the article.
function fingerprint(block: Element) {
  let h = 2166136261
  function add(text: string) {
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  }
  add(block.tagName)
  add(block.textContent ?? '')
  for (const el of block.querySelectorAll('[data-checked],a,strong,em,code')) {
    add(el.tagName)
    add(el.getAttribute('data-checked') || el.getAttribute('href') || '')
  }
  return h >>> 0
}
function collect(editor: Reader) {
  blocks = Array.from(editor.dom.children).slice(0, 2048)
  hashes = blocks.map(fingerprint)
}
function locate() {
  const top = page.scrollTop
  if (!top || !blocks.length) return { top, anchor: -1, offset: 0 }
  const y = page.getBoundingClientRect().top
  let left = 0,
    right = blocks.length
  while (left < right) {
    const mid = (left + right) >> 1
    if (blocks[mid].getBoundingClientRect().bottom <= y) left = mid + 1
    else right = mid
  }
  if (left >= blocks.length) return { top, anchor: -1, offset: 0 }
  return { top, anchor: left, offset: blocks[left].getBoundingClientRect().top - y }
}
export function snapshot(editor: Reader) {
  collect(editor)
  return { ...locate(), hashes }
}
export function remember() {
  clearTimeout(saveTimer)
  if (version && !page.hidden) ask('remember', { ...locate(), version }).catch(() => {})
}
page.addEventListener(
  'scroll',
  () => {
    clearTimeout(saveTimer)
    if (version) saveTimer = setTimeout(remember, 240)
  },
  { passive: true },
)
export function pauseReading() {
  version = null
  clearTimeout(saveTimer)
  CSS.highlights?.delete('lightChanges')
}
function highlight(old: number[]) {
  const counts = new Map()
  for (const n of old) counts.set(n, (counts.get(n) || 0) + 1)
  const ranges = []
  for (const [index, hash] of hashes.entries()) {
    if (counts.get(hash)) {
      counts.set(hash, counts.get(hash) - 1)
    } else if (ranges.length < 200) {
      const range = document.createRange()
      range.selectNodeContents(blocks[index])
      ranges.push(range)
    }
  }
  if (CSS.highlights && ranges.length) {
    CSS.highlights.set('lightChanges', new Highlight(...ranges))
    clearTimeout(clearTimer)
    clearTimer = setTimeout(() => CSS.highlights.delete('lightChanges'), 12000)
  }
}
function restore(pos: Position | null | undefined) {
  if (!pos) return
  let index = -1
  const old = pos.hashes || []
  if (pos.anchor >= 0 && old.length) {
    // A nearby unchanged paragraph is more stable than a pixel offset after an insertion.
    for (const delta of [0, 1, -1, 2, -2]) {
      const prev = pos.anchor + delta
      const hash = old[prev]
      if (hash === undefined) continue
      const matches = hashes.flatMap((n, i) => (n === hash ? [i] : []))
      if (!matches.length) continue
      index = matches.reduce((a, b) => (Math.abs(b - prev) < Math.abs(a - prev) ? b : a)) - delta
      if (blocks[index]) break
    }
  }
  const anchor = blocks[index]
  if (anchor)
    page.scrollTop +=
      anchor.getBoundingClientRect().top - page.getBoundingClientRect().top - pos.offset
  else page.scrollTop = pos.top || 0
}
export function startReading(
  editor: Reader | null,
  file: OpenFile,
  hint: (s: string) => void,
  previous: Position | null | undefined = file.position,
) {
  pauseReading()
  if (!editor || !file.writable || file.rev) return
  collect(editor)
  version = file.version
  restore(previous)
  if (previous?.version && previous.version !== file.version) {
    if (previous.hashes) highlight(previous.hashes)
    hint(t('已更新', 'Updated'))
  }
  ask('remember', { ...locate(), hashes, version }).catch(() => {})
}
