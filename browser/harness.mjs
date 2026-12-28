import { loadPlugin } from '@kettuai/plugin-api/testing'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const dir = process.env.LIGHT_READ_PACKAGE || join(import.meta.dirname, '..')
const read = (name) => readFileSync(join(dir, 'sh.kettu', 'ui', name), 'utf8')
const html = read('index.html')
  .replace(
    '<link rel="stylesheet" href="reader.css">',
    () => '<style>' + read('reader.css') + '</style>',
  )
  .replace('<script src="reader.js"></script>', '')
const code = read('reader.js')
export const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
export const at = { project: 'A', path: 'notes/doc.md' }
export const session = {
  id: 'S',
  projectKey: 'A',
  projectName: 'A',
  state: 'ready',
  origin: 'user',
  title: '测试',
}
export const make = (source) =>
  loadPlugin(dir, { now: Date.now(), files: { projects: { A: { [at.path]: source } } } })
let count = 0
export async function open(h, options = {}) {
  const page = await browser.newPage({ viewport: options.viewport ?? { width: 840, height: 640 } })
  const errors = []
  if (options.test)
    options.test.after(async () => {
      await page.close()
      if (errors.length) throw errors[0]
    })
  const frame = 'review' + ++count
  const events = []
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e))
  await page.route('**/*', (r) => r.abort())
  await page.exposeFunction('deliver', async (message) => {
    h.clock.now = Date.now()
    const { path } = at
    const file = {
      at,
      name: 'doc.md',
      path,
      text: h.files.text(at),
      size: Buffer.byteLength(h.files.text(at)),
    }
    await h.emit('ui.message', {
      view: 'reader',
      locale: options.lang ?? 'zh-CN',
      context: { session },
      params: {},
      subject: { slot: 'file.preview', id: 'md', file },
      frame,
      message,
    })
    const out = h.posted.findLast((r) => r.frame === frame && r.message.id === message.id)?.message
    events.push({ op: message.op, error: out?.error })
    if (options.hold?.[message.op]) await options.hold[message.op]
    return out
  })
  await page.setContent(html)
  await page.evaluate(
    ({ lang, dark }) => {
      if (dark) document.documentElement.dataset.theme = 'dark'
      window.kettu = {
        locale: lang,
        listeners: [],
        onMessage(fn) {
          this.listeners.push(fn)
        },
        postMessage(m) {
          window.deliver(m).then((r) => this.listeners.forEach((fn) => fn(r)))
        },
      }
    },
    { lang: options.lang ?? 'zh-CN', dark: !!options.dark },
  )
  await page.addScriptTag({ content: code })
  await page.locator('#page').waitFor({ state: 'visible' })
  const article = page.locator('#article .ProseMirror')
  const line = article.locator(':scope > p').first()
  const state = async () =>
    page.evaluate(() => ({
      state: document.querySelector('#state').innerText,
      notice: document.querySelector('#notice').innerText,
      text: document.querySelector('#article').innerText.slice(0, 120),
      editable: document.querySelector('#article .ProseMirror')?.contentEditable,
    }))
  const type = async (text = '改') => {
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(text)
  }
  const save = async () => {
    await page.locator('#save').click()
    await page.waitForFunction(
      () => document.querySelector('#save').hidden || !document.querySelector('#notice').hidden,
    )
  }
  const append = async (text) => {
    await line.evaluate((el) => {
      const node = el.lastChild
      if (node.nodeType !== Node.TEXT_NODE) throw Error('Expected trailing text')
      el.closest('.ProseMirror').focus()
      window.getSelection().collapse(node, node.length)
    })
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    )
    await page.keyboard.insertText(text)
  }
  return { page, article, line, events, state, type, save, append, frame, errors }
}
export const draft = (h) =>
  [...h.storage.entries()].find(([k]) => k.startsWith('draft:'))?.[1]?.text
