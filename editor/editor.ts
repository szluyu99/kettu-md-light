import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { writeBody } from './source.js'
type EditorOptions = { root?: HTMLElement; from?: string; getVersion?: () => string }
type Pictures = Map<string, Promise<{ url?: string } | null>>
import { CrepeBuilder } from '@milkdown/crepe/builder'
import {
  editorViewCtx,
  editorViewOptionsCtx,
  markdownSourceKey,
  sourceParserCtx,
} from '@milkdown/kit/core'
import { Plugin } from '@milkdown/kit/prose/state'
import { taskCheckboxPlugin } from '@milkdown/kit/preset/gfm'
import { $prose } from '@milkdown/kit/utils'
import { imagePaste } from './paste.js'
import { slashMenu } from './slash.js'
import { $, ask, t } from './ui.js'

// Keep metadata separate, even when the editor normalizes the body.
function splitSource(source: string) {
  const bom = source.startsWith('\ufeff') ? '\ufeff' : ''
  const rest = source.slice(bom.length)
  const meta = rest.match(/^(---|\+\+\+)[ \t]*\r?\n(?:[^\n]*\n)*?\1[ \t]*(?:\r?\n|$)/)?.[0] || ''
  return { prefix: bom + meta, body: rest.slice(meta.length), meta }
}
function imageNode(node: ProseNode, pictures: Pictures, from?: string) {
  const { src, alt, title } = node.attrs
  const dom = document.createElement('span')
  dom.className = 'picture'
  dom.textContent = alt || t('图片', 'Image')
  dom.title = String(src).slice(0, 280)
  if (!src || src.length > 2048 || /^(?:[a-z]+:|[\\/])/i.test(src)) return { dom }
  if (!pictures.has(src) && pictures.size < 48)
    pictures.set(
      src,
      ask('picture', { src, from }).catch(() => null),
    )
  pictures.get(src)?.then((result) => {
    if (!result?.url) return
    const img = document.createElement('img')
    img.alt = alt || ''
    img.title = title || ''
    img.onload = () => {
      dom.className = ''
      dom.replaceChildren(img)
    }
    img.src = result.url
  })
  return { dom, ignoreMutation: () => true }
}
export async function makeDocument(
  source: string,
  changed: () => void,
  { root = $('article'), from, getVersion }: EditorOptions = {},
) {
  const pictures: Pictures = new Map()
  let { prefix, body, meta } = splitSource(source)
  let replacing = false
  function metadata() {
    if (from) return
    $('meta').hidden = !meta
    $('meta').querySelector('pre')!.textContent = meta.trimEnd()
  }
  metadata()
  const editor = new CrepeBuilder({
    root,
    defaultValue: body,
    preserveSource: true,
    ariaLabel: t('文章正文', 'Article'),
  })
  if (!from) editor.editor.use($prose(() => imagePaste(getVersion)))
  editor.editor.use(taskCheckboxPlugin).config((ctx) => {
    ctx.update(editorViewOptionsCtx, (opts) => ({
      ...opts,
      nodeViews: { ...opts.nodeViews, image: (node) => imageNode(node, pictures, from) },
      plugins: [
        ...(from ? [] : [slashMenu(ctx)]),
        ...(opts.plugins || []),
        new Plugin({
          view: () => ({
            update(view, old) {
              if (!replacing && view.state.doc !== old.doc && !view.state.doc.eq(old.doc)) changed()
            },
          }),
        }),
      ],
    }))
  })
  await editor.create()
  editor.setReadonly(true)
  const view = editor.editor.action((ctx) => ctx.get(editorViewCtx))
  const parse = editor.editor.action((ctx) => ctx.get(sourceParserCtx))
  view.dom.dataset.placeholder = t('点这里开始写作', 'Click to start writing')
  view.dom.setAttribute('spellcheck', 'false')
  let initial = view.state.doc
  let base = markdownSourceKey.getState(view.state)?.current
  function serialize(safe: boolean) {
    if (view.state.doc.eq(initial)) return source
    const normalized = () => editor.getMarkdown()
    let value = safe
      ? writeBody(base?.source === body ? base : null, view.state.doc, parse, normalized)
      : normalized()
    if (body.includes('\r\n') && !/(^|[^\r])\n/.test(body)) value = value.replace(/\r?\n/g, '\r\n')
    if (meta && !prefix.endsWith('\n') && value) value = '\n' + value
    return prefix + value
  }
  return {
    view,
    dom: view.dom,
    replace(next: string) {
      const doc = splitSource(next)
      replacing = true
      try {
        editor.setMarkdown(doc.body, {
          origin: 'disk',
          addToHistory: false,
          deferWhileComposing: false,
        })
        source = next
        initial = view.state.doc
        base = markdownSourceKey.getState(view.state)?.current
        ;({ prefix, body, meta } = doc)
        metadata()
      } finally {
        replacing = false
      }
    },
    text: () => serialize(true),
    preview() {
      try {
        return serialize(true)
      } catch {
        return serialize(false)
      }
    },
    lock() {
      editor.setReadonly(true)
    },
    enable() {
      editor.setReadonly(false)
    },
    composing() {
      return view.composing
    },
    destroy() {
      return editor.destroy()
    },
  }
}
