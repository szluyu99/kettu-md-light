import type { EditorView } from '@milkdown/kit/prose/view'
import type { Ctx } from '@milkdown/kit/ctx'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
type Query = { from: number; to: number; word: string }
import { TextSelection, Plugin } from '@milkdown/kit/prose/state'
import { closeHistory } from '@milkdown/kit/prose/history'
import { createTable } from '@milkdown/kit/preset/gfm'
import { t, toast } from './ui.js'

// The query stays ordinary editor text until a command is explicitly chosen.
const items = [
  ['p', '正文', 'Paragraph', 'Aa', '段落 plain text paragraph'],
  ['h1', '一级标题', 'Heading 1', 'H1', '标题1 title bt1 #'],
  ['h2', '二级标题', 'Heading 2', 'H2', '标题2 bt2 ##'],
  ['h3', '三级标题', 'Heading 3', 'H3', '标题3 bt3 ###'],
  ['ul', '无序列表', 'Bullet list', '•', '项目符号 bullet list lb -'],
  ['ol', '有序列表', 'Numbered list', '1.', '编号 ordered list 1.'],
  ['todo', '待办列表', 'Task list', '☐', '任务列表 待办事项 清单 复选框 task check db'],
  ['quote', '引用', 'Quote', '“', '块引用 blockquote bq yy >'],
  ['table', '表格', 'Table', '▦', 'grid bg'],
  ['code', '代码块', 'Code block', '</>', 'pre dm'],
  ['hr', '分隔线', 'Divider', '―', '分割线 水平线 rule fgx ---'],
  ['note', '提示引用', 'Note quote', 'i', '提示框 注释 callout tip warning'],
  ['mermaid', '图表代码', 'Mermaid code', '◇', '流程图 diagram chart flow'],
  ['math', '公式代码', 'Math code', '∑', '数学 latex katex $$'],
].map(([id, cn, en, symbol, words]) => ({
  id,
  label: t(cn, en),
  symbol,
  words: [id, cn, en, words].join(' ').toLowerCase(),
}))

function query(view: EditorView): Query | undefined {
  const { selection } = view.state
  const { $from } = selection
  if (!view.editable || !selection.empty || !view.hasFocus()) return
  if (!['paragraph', 'heading'].includes($from.parent.type.name)) return
  // Don't replace required paragraphs inside list items or table cells.
  if (!['doc', 'blockquote'].includes($from.node(-1).type.name)) return
  const end = $from.parentOffset
  const prefix = $from.parent.textBetween(Math.max(0, end - 34), end, '\n', '\ufffc')
  const match = /(?:^|\s)\/([^\s/\\]{0,30})$/u.exec(prefix)
  if (!match) return
  const word = match[1].toLowerCase()
  const from = $from.pos - word.length - 1
  const marks = view.state.schema.marks
  if (
    [marks.inlineCode, marks.link].some(
      (mark) => mark && view.state.doc.rangeHasMark(from, $from.pos, mark),
    )
  )
    return
  return { from, to: $from.pos, word }
}

// Construct a single transaction. If building the new block fails, even the
// original slash and query stay untouched. Preserve inline nodes and marks.
function transform(view: EditorView, ctx: Ctx, range: Query, id: string) {
  const { state } = view
  const { schema } = state
  const tr = closeHistory(state.tr).delete(range.from, range.to)
  const point = tr.doc.resolve(range.from)
  const start = point.before()
  const end = point.after()
  const line = point.parent
  const text = line.content
  const offset = point.parentOffset
  const para = schema.node('paragraph', null, text)
  let blocks: ProseNode | ProseNode[], caret: number
  if (id === 'p' || /^h[123]$/.test(id)) {
    blocks = id === 'p' ? para : schema.node('heading', { level: Number(id[1]) }, text)
    caret = start + 1 + offset
  } else if (id === 'ul' || id === 'ol' || id === 'todo') {
    const attrs: Record<string, boolean | string> = { spread: false }
    if (id === 'ol') Object.assign(attrs, { label: '1.', listType: 'ordered' })
    if (id === 'todo') attrs.checked = false
    const row = schema.node('list_item', attrs, para)
    blocks = schema.node(id === 'ol' ? 'ordered_list' : 'bullet_list', null, row)
    caret = start + 3 + offset
  } else if (id === 'quote' || id === 'note') {
    const children = [para]
    caret = start + 2 + offset
    if (id === 'note') {
      const label = schema.text(t('提示', 'Note'), [schema.mark('strong')])
      const title = schema.node('paragraph', null, label)
      children.unshift(title)
      caret += title.nodeSize
    }
    blocks = schema.node('blockquote', null, children)
  } else {
    // Insert below a non-empty paragraph rather than dropping rich text.
    const pos = text.size ? end : start
    if (id === 'table') {
      blocks = createTable(ctx, 3, 3)
      caret = pos + 4
    } else if (id === 'hr') {
      blocks = [schema.node('hr'), schema.node('paragraph')]
      caret = pos + 2
    } else {
      blocks = schema.node('code_block', { language: id === 'code' ? '' : id })
      caret = pos + 1
    }
    if (text.size) blocks = Array.isArray(blocks) ? [line, ...blocks] : [line, blocks]
  }
  tr.replaceWith(start, end, blocks)
  tr.setSelection(TextSelection.create(tr.doc, caret))
  view.dispatch(tr.scrollIntoView())
  view.focus()
}

export function slashMenu(ctx: Ctx) {
  let box: HTMLDivElement,
    field: HTMLElement,
    current: Query | null = null,
    dismissed: number | null = null,
    matches: typeof items = [],
    active = 0,
    frame = 0
  const close = () => {
    cancelAnimationFrame(frame)
    current = null
    if (box) box.hidden = true
    field?.removeAttribute('aria-activedescendant')
  }
  function select(view: EditorView, index: number) {
    active = index
    for (const [i, el] of Array.from(box.children).entries()) {
      el.setAttribute('aria-selected', String(i === index))
    }
    const row = box.children[index] as HTMLButtonElement
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop
    if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight
    view.dom.setAttribute('aria-activedescendant', row.id)
  }
  function choose(view: EditorView, index: number) {
    const check = query(view)
    const valid =
      current &&
      check &&
      current.from === check.from &&
      current.to === check.to &&
      current.word === check.word
    close()
    if (valid && check && !view.composing) {
      try {
        transform(view, ctx, check, matches[index].id)
      } catch {
        toast(t('此处无法插入该内容。', 'Cannot insert this block here.'))
      }
    }
  }
  function place(view: EditorView) {
    if (!current) return
    const rect = view.coordsAtPos(current.to)
    const below = innerHeight - rect.bottom - 16
    const above = rect.top - 16
    const up = below < 250 && above > below
    const room = up ? above : below
    if (room < 48) {
      close()
      return
    }
    box.style.maxHeight = 'min(21rem,' + room + 'px)'
    box.style.left = Math.max(8, Math.min(rect.left, innerWidth - box.offsetWidth - 8)) + 'px'
    box.style.top = (up ? rect.top - 6 - box.offsetHeight : rect.bottom + 6) + 'px'
  }
  function show(view: EditorView) {
    if (view.composing) return
    const next = query(view)
    if (!next) {
      dismissed = null
      close()
      return
    }
    if (next.from === dismissed) return
    dismissed = null
    const word = next.word
    matches = items.filter((item) => item.words.includes(word))
    if (!matches.length) {
      close()
      return
    }
    const exact = matches.findIndex((item) => item.id === word || item.label.toLowerCase() === word)
    if (exact > 0) matches.unshift(...matches.splice(exact, 1))
    current = next
    box.replaceChildren(
      ...matches.map((item, i) => {
        const row = document.createElement('button')
        row.type = 'button'
        row.id = 'cmd-' + item.id
        row.tabIndex = -1
        row.setAttribute('role', 'option')
        row.setAttribute('aria-label', item.label)
        const glyph = document.createElement('b')
        glyph.textContent = item.symbol
        const hint = document.createElement('span')
        hint.textContent = '/' + item.id
        row.append(glyph, item.label, hint)
        row.addEventListener('pointermove', () => {
          if (i !== active) select(view, i)
        })
        row.addEventListener('mousedown', (e) => e.preventDefault())
        row.addEventListener('click', () => choose(view, i))
        return row
      }),
    )
    box.scrollTop = 0
    box.hidden = false
    place(view)
    if (current) select(view, 0)
  }
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (!current || event.isComposing || view.composing || event.keyCode === 229) return false
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
        if (event.key === 'Escape') {
          dismissed = current.from
          close()
        } else if (event.key === 'Enter' || event.key === 'Tab') choose(view, active)
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const step = event.key === 'ArrowDown' ? 1 : -1
          select(view, (active + step + matches.length) % matches.length)
        } else return false
        return true
      },
    },
    view(view) {
      box = document.createElement('div')
      box.id = 'slashMenu'
      box.hidden = true
      box.setAttribute('role', 'listbox')
      box.setAttribute('aria-label', t('排版指令', 'Formatting commands'))
      document.body.append(box)
      const events = new AbortController()
      const { signal } = events
      field = view.dom
      field.setAttribute('aria-controls', box.id)
      view.dom.addEventListener('blur', close, { signal })
      view.dom.addEventListener('compositionstart', close, { signal })
      view.dom.addEventListener(
        'compositionend',
        () => {
          frame = requestAnimationFrame(() => show(view))
        },
        { signal },
      )
      document.addEventListener(
        'pointerdown',
        (e) => {
          if (e.target instanceof Node && !box.contains(e.target)) close()
        },
        { signal },
      )
      window.addEventListener('blur', close, { signal })
      window.addEventListener('resize', () => place(view), { signal })
      document.getElementById('page')!.addEventListener('scroll', () => place(view), { signal })
      return {
        update(view, prev) {
          if (!view.editable || view.composing) {
            close()
            return
          }
          if (prev.doc !== view.state.doc) show(view)
          else if (!prev.selection.eq(view.state.selection)) {
            dismissed = null
            close()
          }
        },
        destroy() {
          events.abort()
          close()
          box.remove()
        },
      }
    },
  })
}
