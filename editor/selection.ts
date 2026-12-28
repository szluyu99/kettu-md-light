import type { EditorView } from '@milkdown/kit/prose/view'
import type { EditorState } from '@milkdown/kit/prose/state'
import type { Node as ProseNode, Mark } from '@milkdown/kit/prose/model'
import type { Anchor } from './protocol.js'
type Choice = {
  view: EditorView
  doc: ProseNode
  range: Range
  text: string
  from: number
  to: number
}
import { toggleMark } from '@milkdown/kit/prose/commands'
import { $, bridge, t, toast } from './ui.js'

const names: Record<string, string> = {
  strong: t('加粗', 'Bold'),
  emphasis: t('斜体', 'Italic'),
  strike_through: t('删除线', 'Strikethrough'),
  inlineCode: t('行内代码', 'Inline code'),
  link: t('链接', 'Link'),
}
const pop = $('popup')
const marks = [...pop.querySelectorAll<HTMLButtonElement>('[data-mark]')]
const canQuote = typeof bridge?.quoteSelection === 'function'
let choice: Choice | null = null,
  frame: number

export function hideSelection() {
  cancelAnimationFrame(frame)
  pop.hidden = true
  choice = null
  $('linkForm').hidden = true
  $('selectionTools').hidden = false
  CSS.highlights?.delete('linkEdit')
}

function place() {
  if (pop.hidden || !choice) return
  const rect = choice.range.getBoundingClientRect()
  const page = $('page').getBoundingClientRect()
  if (rect.bottom < page.top || rect.top > page.bottom) {
    hideSelection()
    return
  }
  const { offsetWidth: w, offsetHeight: h } = pop
  const above = rect.top - h - 7
  const below = rect.bottom + 7
  const left = rect.left + (rect.width - w) / 2
  pop.style.left = Math.max(6, Math.min(innerWidth - w - 6, left)) + 'px'
  pop.style.top = Math.max(6, Math.min(innerHeight - h - 6, above >= 6 ? above : below)) + 'px'
}
function linkAt(state: EditorState): Mark | undefined {
  const { from, to } = state.selection
  let link: Mark | undefined
  state.doc.nodesBetween(from, to, (node) => {
    if (!link && node.isText) link = state.schema.marks.link.isInSet(node.marks)
    return !link
  })
  return link
}
function capture(view: EditorView | undefined, canComment: boolean) {
  if (!view || view.composing || !$('linkForm').hidden) return
  if (!view.editable && !canComment && !canQuote) {
    hideSelection()
    return
  }
  const sel = window.getSelection()
  const { selection, doc, schema } = view.state
  const { from, to } = selection
  if (
    !sel?.rangeCount ||
    sel.isCollapsed ||
    selection.empty ||
    !view.dom.contains(sel.anchorNode) ||
    !view.dom.contains(sel.focusNode)
  ) {
    hideSelection()
    return
  }
  const range = sel.getRangeAt(0).cloneRange()
  const text = range.toString()
  if (!text.trim()) {
    hideSelection()
    return
  }
  choice = { view, range, text, doc, from, to }
  for (const button of marks) {
    const mark = schema.marks[button.dataset.mark!]
    button.hidden = !view.editable || !mark
    if (button.hidden) continue
    button.disabled = !toggleMark(mark)(view.state)
    button.setAttribute('aria-pressed', String(doc.rangeHasMark(from, to, mark)))
  }
  $('annotate').hidden = !canComment
  $('quoteSelection').hidden = !canQuote
  $('divider').hidden = !view.editable || (!canComment && !canQuote)
  pop.hidden = false
  place()
}
function anchorFor({ view, range, text }: Choice) {
  const quote = text.trim()
  const before = range.cloneRange()
  before.selectNodeContents(view.dom)
  before.setEnd(range.startContainer, range.startOffset)
  const pos = before.toString().length + text.indexOf(quote)
  const full = view.dom.textContent ?? ''
  const end = pos + quote.length
  return { quote, before: full.slice(Math.max(0, pos - 28), pos), after: full.slice(end, end + 28) }
}
function stillSelected() {
  if (!choice) return false
  const { view, from, to, doc } = choice
  const sel = view.state.selection
  return (
    !view.isDestroyed &&
    !view.composing &&
    doc === view.state.doc &&
    sel.from === from &&
    sel.to === to
  )
}
function openLink() {
  if (!choice) return
  $('address').value = linkAt(choice.view.state)?.attrs.href || ''
  $('removeLink').hidden = !$('address').value
  $('linkForm').hidden = false
  $('selectionTools').hidden = true
  if (CSS.highlights) CSS.highlights.set('linkEdit', new Highlight(choice.range))
  place()
  $('address').focus()
  $('address').select()
}
function validAddress(href: string) {
  if (!href || /[\x00-\x1f\x7f-\x9f\u200b-\u200d\u2028\u2029\ufeff]/u.test(href)) return false
  try {
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(
      new URL(href, 'https://local.invalid/').protocol,
    )
  } catch {
    return false
  }
}
function applyLink(href: string | null) {
  if (!choice || !stillSelected() || !choice.view.editable) {
    hideSelection()
    return
  }
  const { view, from, to } = choice
  const { state } = view
  const link = state.schema.marks.link
  const old = linkAt(state)
  const tr = state.tr.removeMark(from, to, link)
  if (href) tr.addMark(from, to, link.create({ href, title: old?.attrs.title || null }))
  hideSelection()
  view.dispatch(tr)
  view.focus()
}

export function bindSelection(
  getView: () => EditorView | undefined,
  canComment: () => boolean,
  startComment: (anchor: Anchor) => void,
) {
  const update = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => capture(getView(), canComment()))
  }
  let dragging = false
  document.addEventListener('pointerdown', (e) => {
    if (!(e.target instanceof Node) || pop.contains(e.target)) return
    dragging = $('article').contains(e.target)
    hideSelection()
  })
  document.addEventListener('pointerup', () => {
    if (dragging) update()
    dragging = false
  })
  document.addEventListener('pointercancel', () => {
    dragging = false
  })
  $('article').addEventListener('keyup', (e) => {
    if (!e.isComposing && (e.shiftKey || ((e.metaKey || e.ctrlKey) && e.key === 'a'))) update()
  })
  document.addEventListener('selectionchange', () => {
    if (dragging || !$('linkForm').hidden) return
    const sel = window.getSelection()
    if (sel?.isCollapsed) hideSelection()
    else if (sel && $('article').contains(sel.anchorNode)) update()
  })
  $('page').addEventListener('scroll', place, { passive: true })
  window.addEventListener('resize', place)
  $('selectionTools').onpointerdown = (e) => e.preventDefault()
  for (const button of marks) {
    const name = button.dataset.mark!
    button.title = names[name]
    button.setAttribute('aria-label', names[name])
    button.onclick = () => {
      if (!choice || !stillSelected() || !choice.view.editable) {
        hideSelection()
        return
      }
      if (name === 'link') {
        openLink()
        return
      }
      const { view } = choice
      toggleMark(view.state.schema.marks[name])(view.state, view.dispatch)
      view.focus()
      update()
    }
  }
  $('linkForm').onsubmit = (e) => {
    e.preventDefault()
    const href = $('address').value.trim()
    if (!validAddress(href)) {
      toast(t('请输入有效的网址、文件路径或锚点。', 'Enter a valid URL, file path or fragment.'))
      $('address').focus()
      return
    }
    applyLink(href)
  }
  $('cancelLink').onclick = () => {
    const view = choice?.view
    hideSelection()
    view?.focus()
    update()
  }
  $('address').onkeydown = (e) => {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      $('cancelLink').click()
    }
  }
  $('removeLink').onclick = () => applyLink(null)
  $('quoteSelection').onclick = () => {
    if (!choice || !canQuote || !stillSelected()) return
    // The optional file preview API needs the live selection during this click.
    if (!bridge?.quoteSelection?.()) {
      toast(t('请选择 2,000 字以内的正文再试。', 'Select up to 2,000 characters and try again.'))
      return
    }
    hideSelection()
    window.getSelection()?.removeAllRanges()
  }
  $('annotate').onclick = () => {
    if (!choice || !stillSelected() || !canComment()) return
    if (choice.text.trim().length > 1800) {
      toast(t('请选取 1,800 字以内的片段', 'Select up to 1,800 characters'))
      return
    }
    const anchor = anchorFor(choice)
    hideSelection()
    startComment(anchor)
  }
}
