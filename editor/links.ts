import { $, ask, t, toast } from './ui.js'
import { makeDocument } from './editor.js'

const panel = $('linked')
const root = $('linkedArticle')
let preview: Awaited<ReturnType<typeof makeDocument>> | null = null,
  loading = false,
  generation = 0
$('linkedClose').ariaLabel = t('关闭预览', 'Close preview')
$('linkedClose').onclick = () => panel.close()
panel.addEventListener('close', async () => {
  generation++
  const old = preview
  preview = null
  if (old) await old.destroy()
})
function heading(dom: HTMLElement, fragment?: string) {
  if (!fragment) {
    dom.scrollIntoView({ block: 'start' })
    return
  }
  const slug = (text: string) =>
    text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
      .replace(/\s+/g, '-')
  const name = decodeURIComponent(fragment).toLowerCase()
  const used = new Set()
  for (const el of dom.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const base = slug(el.textContent || '')
    let id = base,
      i = 0
    while (used.has(id)) id = base + '-' + ++i
    used.add(id)
    if (id === name || id === slug(name)) {
      el.scrollIntoView({ block: 'start' })
      if (CSS.highlights) {
        const range = document.createRange()
        range.selectNodeContents(el)
        CSS.highlights.set('tocTarget', new Highlight(range))
        setTimeout(() => CSS.highlights.delete('tocTarget'), 1600)
      }
      return
    }
  }
  toast(t('未找到这个标题', 'Heading not found'))
}
export function bindLinks(dom: HTMLElement, from = '') {
  dom.addEventListener('click', async (e) => {
    const a = e.target instanceof Element ? e.target.closest('a') : null
    if (!a) return
    e.preventDefault()
    if (e.altKey || loading) return
    const href = a.getAttribute('href') || ''
    const [path, fragment] = href.split('#')
    const ticket = generation
    try {
      if (!path) {
        heading(dom, fragment)
        return
      }
      if (/^[a-z][a-z0-9+.-]*:|^[\\/]/i.test(path)) {
        toast(href.slice(0, 145))
        return
      }
      loading = true
      const src = from.slice(0, from.lastIndexOf('/') + 1) + path
      const data = await ask('follow', { src })
      if (!dom.isConnected || ticket !== generation) return
      if (data.same) {
        if (panel.open) panel.close()
        heading($('article'), fragment)
        return
      }
      // Keep the current preview intact until the new document can actually be shown.
      const container = document.createElement('div')
      const next = await makeDocument(data.text, () => {}, { root: container, from: src })
      if (!dom.isConnected || ticket !== generation) {
        await next.destroy()
        return
      }
      const old = preview
      preview = next
      bindLinks(next.dom, src)
      $('linkedPath').textContent = data.path
      root.replaceChildren(container)
      if (!panel.open) panel.showModal()
      root.scrollTop = 0
      if (old) await old.destroy()
      if (fragment && preview === next) heading(next.dom, fragment)
    } catch {
      toast(
        t(
          '无法打开链接。仅可预览项目内的 Markdown。',
          'Only Markdown files in this project can be previewed.',
        ),
      )
    } finally {
      loading = false
    }
  })
}
