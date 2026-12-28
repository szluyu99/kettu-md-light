import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { loadPlugin } from '@kettuai/plugin-api/testing'

const base = path.resolve(import.meta.dirname, '..')
const session = {
  id: 'sessionA',
  projectKey: 'A',
  projectName: 'A',
  state: 'ready',
  title: '稿件讨论',
  origin: 'user',
}
const initial = '# 周末\n\n周日早上八点，骑行队出发了。\n'
const note = { quote: '骑行队', before: '八点，', after: '出发了', body: '把队名写具体一些' }
const setup = (content = initial) => {
  const p = loadPlugin(base, {
    files: {
      projects: {
        A: {
          'draft.md': content,
          'other.md': 'other',
          'voice.txt': 'untouched',
          'img.png': new Uint8Array([0, 1, 2]),
        },
        B: { 'draft.md': 'another project' },
      },
      sessions: { sessionA: { 'draft.md': 'worktree' } },
    },
  })
  let id = 0
  const at = { project: 'A', path: 'draft.md' }
  async function send(op, fields = {}, loc = at, options = {}) {
    const ticket = ++id
    const file = { path: loc.path, name: loc.path, at: loc, text: 'cached text', size: 100 }
    await p.emit('ui.message', {
      view: 'reader',
      frame: 'f' + ticket,
      locale: 'zh-CN',
      context: { session },
      subject: { id: 'md', slot: 'file.preview', file },
      message: { op, id: ticket, ...fields },
      ...options,
    })
    const rec = p.posted.find((e) => e.message.id === ticket)
    assert.equal(rec.frame, options.frame ?? 'f' + ticket)
    return rec.message
  }
  const run = (entry, s) =>
    p.hook('slot.run', {
      ...entry,
      session: s,
      text: '原有的输入',
      locale: 'zh-CN',
    })
  const insert = (s = session) => run({ slot: 'menu.item', in: 'composer', id: 'insert-notes' }, s)
  const shortcut = (s = session) => run({ slot: 'composer.action', id: 'insert-notes-button' }, s)
  return { p, at, send, insert, shortcut }
}
test('file preview is not a write; missing or cut locations are read-only', async () => {
  const { p, at, send } = setup()
  const doc = await send('open')
  assert.equal(doc.text, initial)
  assert.equal(doc.writable, true)
  assert.equal(p.files.text(at), initial)
  const bad = {
    subject: {
      slot: 'file.preview',
      id: 'md',
      file: { name: 'draft.md', cut: true, text: '# 只读' },
    },
  }
  assert.equal((await send('open', {}, at, bad)).writable, false)
  assert.equal((await send('save', { text: 'X' }, at, bad)).error, 'readonly')
  assert.equal((await send('open', {}, { ...at, path: 'voice.txt' })).writable, false)
  assert.equal((await send('save', {})).error, 'draftConflict')
  assert.equal(p.files.text(at), initial)
})
test('draft, restore and commit use the host path and preserve Unicode, BOM and CRLF', async () => {
  const { p, at, send } = setup()
  const { version } = await send('open')
  const text = '\ufeff# 中文🦊\r\n\r\n今天\r\n'
  const { rev } = await send('draft', { version, text, rev: null })
  assert.ok(rev)
  assert.equal((await send('open')).match, true)
  assert.equal((await send('restore', { rev })).text, text)
  assert.equal(p.files.text(at), initial)
  const saved = await send('save', {
    version,
    rev,
    top: 317,
    at: { project: 'A', path: 'other.md' },
  })
  assert.ok(saved.version && saved.version !== version)
  assert.equal(p.files.text(at), text)
  assert.equal(p.files.text({ ...at, path: 'other.md' }), 'other')
  const now = await send('open')
  assert.equal(now.top, 317)
  assert.equal(now.rev, null)
})
test('a concurrent write or deletion blocks save; the draft is recoverable', async () => {
  for (const change of ['Agent 改过的段落', null]) {
    const { p, send, at } = setup()
    const { version } = await send('open')
    const { rev } = await send('draft', { version, text: '人工修改' })
    await p.files.change(at, change)
    assert.equal((await send('save', { rev, version })).error, 'conflict')
    assert.equal(p.files.text(at), change)
    assert.equal((await send('restore', { rev })).text, '人工修改')
    if (change) assert.equal((await send('open')).match, false)
  }
})
test('two views cannot overwrite each other’s draft or commit another revision', async () => {
  const { p, at, send } = setup()
  const { version } = await send('open')
  const [one, two] = await Promise.all([
    send('draft', { version, text: '甲' }),
    send('draft', { version, text: '乙' }),
  ])
  assert.equal(two.error, 'draftConflict')
  assert.equal((await send('save', { version, rev: 'bogus' })).error, 'draftConflict')
  assert.equal((await send('restore', { rev: one.rev })).text, '甲')
  await send('forget', { rev: one.rev })
  assert.equal((await send('open')).rev, null)
  assert.equal(p.files.text(at), initial)
})
test('empty Markdown and worktrees resolve independently of similarly named files', async () => {
  const { p, at, send } = setup('')
  const loc = { session: 'sessionA', path: 'draft.md' }
  assert.equal((await send('open')).text, '')
  const { version, text } = await send('open', {}, loc)
  assert.equal(text, 'worktree')
  const { rev } = await send('draft', { version, text: '改动' }, loc)
  assert.ok((await send('save', { version, rev }, loc)).version)
  assert.equal(p.files.text(loc), '改动')
  assert.equal(p.files.text(at), '')
})
test('notes stay outside Markdown and are only inserted into the matching composer', async () => {
  const { p, send, insert, at } = setup()
  const one = (await send('note', { note })).notes[0]
  assert.equal((await send('open')).notes[0].quote, note.quote)
  const second = (await send('note', { note: { ...note, body: '改一下时间', quote: '八点' } }))
    .notes[1]
  const { insert: text, replace } = await insert()
  assert.ok([note.quote, note.body, '改一下时间', 'draft.md'].every((v) => text.includes(v)))
  assert.equal(replace, undefined)
  assert.equal((await insert({ ...session, id: 'sessionB', projectKey: 'B' })).insert, undefined)
  assert.equal((await insert({ ...session, id: 'sessionC' })).insert, undefined)
  assert.equal((await send('open', {}, { ...at, project: 'B' })).notes.length, 0)
  await send('resolve', { uid: one.uid, done: true })
  assert.ok(!(await insert()).insert.includes(note.body))
  await send('note', { note: { ...second, body: '改为八点半' } })
  assert.match((await insert()).insert, /改为八点半/)
  await send('remove', { uid: second.uid })
  assert.ok(!(await insert()).insert)
  assert.equal(p.files.text(at), initial)
  assert.equal(p.requests.length, 0)
})
test('the optional button inserts the same pending threads as the menu or gives a notice', async () => {
  const { p, send, insert, shortcut } = setup()
  const empty = await shortcut()
  assert.deepEqual(Object.keys(empty), ['notice'])
  assert.match(empty.notice, /待处理批注/)
  const { uid } = (await send('note', { note })).notes[0]
  await send('reply', { uid, text: '写成周末骑行队' })
  const done = (await send('note', { note: { ...note, body: '已确认时间' } })).notes[1]
  await send('resolve', { uid: done.uid, done: true })
  const result = await shortcut()
  assert.deepEqual(Object.keys(result), ['insert'])
  assert.equal(result.insert, (await insert()).insert)
  assert.match(result.insert, /draft\.md/)
  assert.match(result.insert, /把队名写具体一些\n   回复 写成周末骑行队/)
  assert.doesNotMatch(result.insert, /已确认时间|原有的输入/)
  for (const other of [{ id: 'sessionB', projectKey: 'B' }, { id: 'sessionC' }])
    assert.equal((await shortcut({ ...session, ...other })).notice, empty.notice)
  await send('resolve', { uid, done: true })
  assert.equal((await shortcut()).notice, empty.notice)
  assert.equal(p.requests.length, 0)
})
test('only the declared button and composer menu entry can insert notes', async () => {
  const { p, send } = setup()
  await send('note', { note })
  for (const entry of [
    { slot: 'composer.action', id: 'insert-notes' },
    { slot: 'menu.item', in: 'composer', id: 'insert-notes-button' },
    { slot: 'menu.item', in: 'message', id: 'insert-notes' },
    { slot: 'message.action', id: 'insert-notes-button' },
  ])
    assert.equal(await p.hook('slot.run', { ...entry, session, locale: 'zh-CN' }), undefined)
})
test('reject unsafe image paths, scripts and remote resources', async () => {
  const { send, p } = setup()
  assert.equal((await send('picture', { src: './img.png?x#y' })).url, 'data:image/png;base64,AAEC')
  for (const src of [
    'voice.txt',
    'data:image/png,x',
    'https://example.net/p.png',
    '../img.png',
    '/img.png',
    '%2e%2e/img.png',
    'file.svg',
  ])
    assert.equal((await send('picture', { src })).url, undefined)
  assert.equal(p.requests.length, 0)
})
test('a multi-part read is complete; oversized and binary documents are protected', async () => {
  const content = '早'.repeat(93000) + '🌙'
  assert.equal((await setup(content).send('open')).text, content)
  for (const bytes of ['大'.repeat(300000), new Uint8Array([255]), 'a\0b'])
    assert.equal((await setup(bytes).send('open')).writable, false)
})
test('the fallback explains how to open a file, or returns Markdown to read', async () => {
  const { p } = setup()
  assert.match((await p.hook('view.data', { view: 'plain', locale: 'zh-CN' })).body, /轻阅/)
  assert.equal(
    (
      await p.hook('view.data', {
        view: 'plain',
        locale: 'en',
        subject: { file: { name: 'a.md', text: initial } },
      })
    ).body,
    initial,
  )
})
test('when only the project is known, the project must still match the composer', async () => {
  const { send, insert, at } = setup()
  await send('note', { note }, at, { context: { project: { projectKey: 'A' } } })
  assert.match((await insert()).insert, /骑行队/)
  assert.equal((await insert({ id: 'other', projectKey: 'B' })).insert, undefined)
})

test('leaving immediately writes through once and keeps existing annotations', async () => {
  const { send, p, at } = setup()
  const { version } = await send('open')
  const { notes } = await send('note', { note })
  const text = initial + '\n新增正文。\n'
  const saved = await send('commit', { version, text, top: 99 })
  assert.ok(saved.version)
  assert.equal(p.files.text(at), text)
  const next = await send('open')
  assert.equal(next.rev, null)
  assert.equal(next.top, 99)
  assert.deepEqual(next.notes, notes)
})
test('only the same view may commit ahead of its own draft acknowledgement', async () => {
  const { send, p, at } = setup()
  const { version } = await send('open')
  const frame = { frame: 'same-frame' }
  const { rev } = await send('draft', { version, text: '刚输入的内容' }, at, frame)
  assert.ok(rev)
  assert.equal((await send('commit', { version, text: '另一个窗口' })).error, 'draftConflict')
  assert.equal(p.files.text(at), initial)
  const saved = await send('commit', { version, text: '最终内容' }, at, frame)
  assert.ok(saved.version)
  assert.equal(p.files.text(at), '最终内容')
  assert.equal((await send('open')).rev, null)
})
test('a competing edit leaves the original file and local changes recoverable', async () => {
  const { send, p, at } = setup()
  const { version } = await send('open')
  await p.files.change(at, 'Agent 的改动')
  assert.equal((await send('commit', { version, text: '我的改动' })).error, 'conflict')
  assert.equal(p.files.text(at), 'Agent 的改动')
  const { rev, match } = await send('open')
  assert.ok(rev)
  assert.equal(match, false)
  assert.equal((await send('restore', { rev })).text, '我的改动')
})

test('the composer shortcut is opt-in and points to the existing menu with no new permissions', () => {
  const manifest = JSON.parse(readFileSync(path.join(base, 'plugin.json'), 'utf8')).extensions[
    'sh.kettu'
  ]
  assert.deepEqual(manifest.permissions, ['files.read', 'files.write', 'sessions.summary'])
  assert.deepEqual(manifest.events ?? [], [])
  assert.deepEqual(
    manifest.slots.map((s) => [s.slot, s.id, s.of]),
    [
      ['file.preview', 'md', undefined],
      ['menu.item', 'insert-notes', undefined],
      ['composer.action', 'insert-notes-button', 'insert-notes'],
    ],
  )
  assert.deepEqual(manifest.slots.find((s) => s.id === 'insert-notes').when.in, ['composer'])
})
test('file quotes remain capability gated without a pending quote', () => {
  const html = readFileSync(path.join(base, 'sh.kettu/ui/index.html'), 'utf8')
  assert.doesNotMatch(html, /askPassage|quoteBox|askIcon/)
  assert.match(html, /id="quoteSelection" hidden/)
  const selection = readFileSync(path.join(base, 'editor/selection.ts'), 'utf8')
  assert.match(selection, /typeof bridge\?\.quoteSelection\s*===\s*["']function["']/)
  assert.doesNotMatch(selection, /beforeSend|clipboard|ui\.compose|sessions\.start/)
  assert.match(html, /id="annotate"/)
})
test('old preview requests cannot stage content or change a future message', async () => {
  const { p, send, at } = setup()
  await send('question', { text: '旧页面的选段' })
  assert.equal((await send('open')).citation, undefined)
  assert.equal(await p.hook('session.beforeSend', { sessionId: session.id, session }), undefined)
  assert.equal(
    await p.hook('slot.run', { slot: 'menu.item', in: 'composer', id: 'insert-question', session }),
    undefined,
  )
  assert.equal(p.items.size, 0)
  assert.equal(p.pendingTimers(), 0)
  assert.equal(p.files.text(at), initial)
})
test('legacy comment threads retain replies and edits without changing the passage', async () => {
  const { p, at, send, insert } = setup()
  const { uid } = (await send('note', { note })).notes[0]
  const oldKey = [...p.storage.keys()].find((x) => x.startsWith('notes:'))
  p.storage.set(oldKey, [{ ...note, uid, done: false }])
  const one = (await send('reply', { uid, text: '先不改时间' })).notes[0]
  assert.equal(one.body, note.body)
  assert.equal(one.created, undefined)
  assert.equal(one.replies[0].body, '先不改时间')
  const replyId = one.replies[0].uid
  await send('reply', { uid, replyId, text: '改成九点' })
  const latest = (await send('open')).notes[0]
  assert.equal(latest.quote, note.quote)
  assert.equal(latest.replies[0].body, '改成九点')
  assert.match((await insert()).insert, /改成九点/)
  await send('resolve', { uid, done: true })
  assert.equal((await insert()).insert, undefined)
  assert.ok((await send('reply', { uid, text: '不能直接回复' })).error)
  await send('resolve', { uid, done: false })
  assert.ok((await send('reply', { uid, text: ' ' })).error)
  await send('remove', { uid, replyId })
  assert.equal((await send('open')).notes[0].replies.length, 0)
  assert.equal(p.files.text(at), initial)
})

test('resolving preserves replies, deleting a thread only removes that thread', async () => {
  const { p, at, send, shortcut } = setup()
  const { uid } = (await send('note', { note })).notes[0]
  await send('reply', { uid, text: '先核对队名' })
  const other = (await send('note', { note: { ...note, quote: '八点', body: '核对出发时间' } }))
    .notes[1]
  await send('resolve', { uid, done: true })
  const resolved = (await send('open')).notes[0]
  assert.equal(resolved.done, true)
  assert.equal(resolved.replies[0].body, '先核对队名')
  assert.doesNotMatch((await shortcut()).insert, /先核对队名/)
  await send('resolve', { uid, done: false })
  assert.match((await shortcut()).insert, /先核对队名/)
  for (const replyId of ['', 'missing']) assert.ok((await send('remove', { uid, replyId })).error)
  assert.equal((await send('open')).notes[0].replies.length, 1)
  await send('remove', { uid })
  assert.deepEqual((await send('open')).notes, [other])
  assert.doesNotMatch((await shortcut()).insert, /先核对队名|骑行队/)
  assert.ok((await send('resolve', { uid, done: false })).error)
  await send('resolve', { uid: other.uid, done: true })
  await send('remove', { uid: other.uid })
  assert.equal((await send('open')).notes.length, 0)
  assert.equal((await shortcut()).insert, undefined)
  assert.equal(p.files.text(at), initial)
})

test('a passive reader returns to the same paragraph, including after an external write', async () => {
  const { send, at, p } = setup()
  const { version } = await send('open')
  await send('remember', { version, top: 188, anchor: 1, offset: -3, hashes: [213, 345] })
  const prior = await send('open')
  assert.equal(prior.top, 188)
  assert.equal(prior.position.anchor, 1)
  assert.deepEqual(prior.position.hashes, [213, 345])
  assert.equal((await send('open', {}, { ...at, path: 'other.md' })).top, 0)
  assert.equal((await send('open', {}, { ...at, project: 'B' })).top, 0)
  assert.equal((await send('probe')).version, version)
  const next = '# 新开头\n\n' + initial
  await p.files.change(at, next)
  const opened = await send('open')
  assert.notEqual(opened.version, version)
  assert.equal(opened.position.version, version)
  assert.equal(opened.text, next)
  assert.equal((await send('probe')).version, opened.version)
  await send('remember', { version: opened.version, top: 217, hashes: [1, 213, 345] })
  await send('remember', { version, top: 99 })
  assert.equal((await send('open')).top, 217)
  assert.equal(p.files.text(at), next)
})
test('local Markdown links use the source folder, stay read-only, and never leave the project', async () => {
  const { send, p, at } = setup()
  const nested = { ...at, path: 'folder/story.md' }
  await p.files.change(nested, '# story')
  assert.equal((await send('follow', { src: '../other.md#heading' }, nested)).text, 'other')
  assert.equal((await send('follow', { src: 'folder/story.md' })).text, '# story')
  assert.equal((await send('follow', { src: 'draft.md#周末' })).same, true)
  for (const src of [
    'voice.txt',
    '../other.md',
    'file:///tmp/draft.md',
    '%2fother.md',
    '%2e%2e/other.md',
    'https://x/other.md',
    '%',
    '..%5Cother.md',
  ]) {
    assert.ok((await send('follow', { src })).error, src)
  }
  const { version } = await send('open')
  await send('commit', { version, text: 'edited', path: 'other.md' })
  assert.equal(p.files.text({ ...at, path: 'other.md' }), 'other')
  assert.equal(p.requests.length, 0)
})
test('pasting writes only a generated sibling PNG and rejects stale or oversize data', async () => {
  const { send, p, at } = setup()
  const loc = { ...at, path: 'notes/post.md' }
  await p.files.change(loc, '# hello')
  const { version } = await send('open', {}, loc)
  const base64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXyUAAAAASUVORK5CYII='
  const { src } = await send('pasteImage', { base64, version, path: '../other.md' }, loc)
  assert.match(src, /^assets\/light-[0-9a-f]{24}\.png$/)
  assert.equal((await send('picture', { src }, loc)).url, 'data:image/png;base64,' + base64)
  assert.equal(p.files.text(loc), '# hello')
  assert.equal(p.files.text({ ...at, path: 'other.md' }), 'other')
  for (const data of [
    'AAAA',
    'data:image/png;base64,' + base64,
    'iVBORw0KGgo' + 'a'.repeat(700001),
  ]) {
    assert.ok((await send('pasteImage', { version, base64: data }, loc)).error)
  }
  await p.files.change(loc, 'changed')
  assert.equal((await send('pasteImage', { base64, version }, loc)).error, 'conflict')
})

test('an explicit session choice takes precedence over newer project-level comments', async () => {
  const { send, insert, shortcut, at, p } = setup()
  await send('note', { note })
  p.clock.now += 500
  await send(
    'note',
    { note: { ...note, body: '另一篇文章', quote: 'other' } },
    { ...at, path: 'other.md' },
    { context: { project: { projectKey: 'A' } } },
  )
  for (const action of [insert, shortcut]) {
    const { insert: text } = await action()
    assert.match(text, /draft\.md/)
    assert.doesNotMatch(text, /other\.md/)
    assert.match((await action({ ...session, id: 'other-session' })).insert, /other\.md/)
  }
})

test('an external write leaves a usable draft revision with the failed commit', async () => {
  const { p, send, at } = setup()
  const { version, writer } = await send('open')
  await p.files.change(at, '外部修改')
  const first = await send('commit', { version, writer, text: '手改一' })
  assert.equal(first.error, 'conflict')
  assert.ok(first.rev)
  const next = await send('draft', { version, writer, rev: first.rev, text: '手改二' })
  assert.equal((await send('restore', { rev: next.rev })).text, '手改二')
  assert.equal(p.files.text(at), '外部修改')
})

test('parallel drafts remain separate, including after a reload or a revision change', async () => {
  const { send, at, p } = setup()
  const { writer: a, version } = await send('open')
  const { writer: b } = await send('open')
  const first = await send('draft', { writer: a, version, text: '甲' }, at, { frame: 'a' })
  const second = await send('draft', { writer: b, version, text: '乙' }, at, { frame: 'b' })
  assert.equal(second.error, 'draftConflict')
  assert.equal(second.copyId, b)
  assert.equal((await send('open')).copies[0], b)
  const saved = await send('readCopy', { copyId: b })
  assert.equal(saved.text, '乙')
  await send('commit', { writer: a, version, rev: first.rev, text: '甲' }, at, { frame: 'a' })
  const attempt = await send('commit', { writer: b, version, text: '乙 + 补充' }, at, {
    frame: 'b',
  })
  assert.equal(attempt.copyId, b)
  assert.equal(p.files.text(at), '甲')
  const updated = await send('readCopy', { copyId: b })
  assert.equal(updated.text, '乙 + 补充')
  assert.equal((await send('forgetCopy', { copyId: b, rev: saved.rev })).error, 'draftConflict')
  assert.deepEqual((await send('open', {}, { ...at, project: 'B' })).copies, [])
  assert.deepEqual((await send('forgetCopy', { copyId: b, rev: updated.rev })).copies, [])
  assert.deepEqual((await send('open')).copies, [])
})

test('reset may only forget this editor’s pending change or a matching revision', async () => {
  const { send, at } = setup()
  const { writer, version } = await send('open')
  await send('draft', { writer, version, text: 'pending' }, at, { frame: 'a' })
  assert.equal(
    (await send('reset', { writer, version }, at, { frame: 'b' })).error,
    'draftConflict',
  )
  assert.ok((await send('open')).rev)
  await send('reset', { writer, version }, at, { frame: 'a' })
  assert.equal((await send('open')).rev, null)
})
