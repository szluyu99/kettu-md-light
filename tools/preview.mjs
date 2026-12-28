// Development only. No file explorer or disk write API; runs the actual plugin
// against an in-memory project supplied to Kettu's official test harness.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from '@kettuai/plugin-api/testing'

const base = fileURLToPath(new URL('../', import.meta.url))
const path = 'sample.md'
const at = { project: 'test', path }
const session = {
  id: 'demo',
  projectKey: at.project,
  title: '样稿会话',
  origin: 'user',
  state: 'ready',
}
const initial = readFileSync(base + 'examples/' + path, 'utf8')
const plugin = loadPlugin(base, {
  now: Date.now(),
  sessions: [session],
  files: {
    projects: {
      test: {
        [path]: initial,
        'aside.md': readFileSync(base + 'examples/aside.md', 'utf8'),
      },
    },
  },
})
const ui = base + 'sh.kettu/ui/'
const bridge =
  '<script>window.kettu={locale:"zh-CN",listeners:[],onMessage(fn){this.listeners.push(fn)},postMessage(m){fetch("/event",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(m)}).then(r=>r.json()).then(r=>this.listeners.forEach(fn=>fn(r)))}}</script>'
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; connect-src 'self'; frame-ancestors 'none'",
  )
  const dest = req.url
  if (dest === '/' && req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=UTF-8')
    res.end(readFileSync(ui + 'index.html', 'utf8').replace('<title>', bridge + '<title>'))
  } else if (dest === '/reader.js' || dest === '/reader.css') {
    res.setHeader('Content-Type', dest.endsWith('css') ? 'text/css' : 'application/javascript')
    res.end(readFileSync(ui + dest))
  } else if (
    dest === '/event' &&
    req.method === 'POST' &&
    req.headers['content-type'] === 'application/json'
  ) {
    try {
      let data = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        data += chunk
        if (data.length > 1000000) throw Error('oversize')
      }
      plugin.clock.now = Date.now()
      const message = JSON.parse(data)
      const file = { at, path, name: path, text: plugin.files.text(at), size: initial.length }
      await plugin.emit('ui.message', {
        view: 'reader',
        locale: 'zh-CN',
        context: { session },
        frame: 'browser',
        params: {},
        subject: { slot: 'file.preview', id: 'md', file },
        message,
      })
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(plugin.posted.findLast((x) => x.message.id === message.id)?.message))
    } catch {
      res.writeHead(400)
      res.end()
    }
  } else {
    res.writeHead(404)
    res.end()
  }
})
server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port + '/'))
