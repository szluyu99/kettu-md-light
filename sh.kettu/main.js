// @ts-check
/// <reference types="@kettuai/plugin-api" />

/** @typedef {import('@kettuai/plugin-api').UiMessage} Request */
/** @typedef {NonNullable<import('@kettuai/plugin-api').ViewSubject['file']>} PreviewFile */
/** @typedef {NonNullable<PreviewFile['at']>} Location */
/** @typedef {{rev:string, version:string, text:string, owner?:string}} Draft */
/** @typedef {{uid:string,body:string,created?:number,edited?:number}} Reply */
/** @typedef {Reply & {quote:string,before:string,after:string,done:boolean,replies?:Reply[]}} Note */
/** @typedef {{top?:number,anchor?:number,offset?:number,hashes?:number[]}} Position */
/** @typedef {Position & {op:string,id:number,writer?:string,copyId?:string,version?:string,rev?:string|null,text?:string,note?:Note,uid?:string,replyId?:string,done?:boolean,src?:string,base64?:string,from?:string}} Message */
/** @typedef {{key:string, path:string, when:number}} Staged */

// Leave room for the host's JSON envelope, annotations and character escapes.
const maxBytes = 768 * 1024
const markdown = /\.(md|markdown|mdown|mkd)$/i
/** @param {string} locale */
const zh = (locale) => locale?.startsWith('zh')
/** @param {string} data */
async function keyOf(data) {
  return (await kettu.call('crypto.sha256', { data })).hex
}
/** @param {string} s */
function fits(s) {
  const json = JSON.stringify(s)
  if (json.length > maxBytes) return false
  let n = 0
  for (const char of json) {
    const cp = char.codePointAt(0) || 0
    n += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
    if (n > maxBytes) return false
  }
  return true
}
// Recovery copies are per open editor. Keys disclose neither article text nor its path.
// Read only the list on open: the content of one draft can approach the message size limit.
/** @param {string} key */
async function copiesFor(key) {
  const prefix = 'copy:' + key + ':'
  const names = await kettu.call('storage.keys')
  return names
    .filter((n) => n.startsWith(prefix))
    .map((n) => n.slice(prefix.length))
    .sort()
    .reverse()
}
/** @param {Message} m */
function checkText(m) {
  if (
    !m.version ||
    typeof m.version !== 'string' ||
    typeof m.text !== 'string' ||
    m.text.includes('\0')
  )
    throw Error('invalid')
  if (!fits(m.text)) throw Error('tooLarge')
  return m.text
}
/** @param {Location} at */
async function readDocument(at) {
  let text = '',
    version = '',
    offset = 0
  for (;;) {
    const part = await kettu.call('files.read', { ...at, as: 'text', offset, length: 262144 })
    if (!part.version || (version && version !== part.version)) throw Error('conflict')
    if (typeof part.text !== 'string' || part.text.includes('\0')) throw Error('readonly')
    if (part.size > maxBytes) throw Error('tooLarge')
    text += part.text
    version = part.version
    if (part.nextOffset === null) break
    if (part.nextOffset <= offset) throw Error('readonly')
    offset = part.nextOffset
  }
  if (!fits(text)) throw Error('tooLarge')
  return { text, version }
}
// Decode once before checking boundaries, even for a Markdown link inside a linked page.
/** @param {Location} at @param {string|undefined} src */
function relativeFile(at, src) {
  if (!src || src.length > 2048) return null
  let path
  try {
    path = decodeURIComponent(src.split(/[?#]/)[0])
  } catch {
    return null
  }
  if (!path || /^[\\/]/.test(path) || /[:\\\x00-\x1f]/.test(path)) return null
  const base = at.path.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!base.length) return null
      base.pop()
    } else base.push(part)
  }
  return base.length ? { ...at, path: base.join('/') } : null
}
/** @param {Location} at @param {string|undefined} src @param {string|undefined} [from] */
async function picture(at, src, from) {
  const base = from ? relativeFile(at, from) : at
  if (!base || !markdown.test(base.path)) return {}
  const loc = relativeFile(base, src)
  if (!loc) return {}
  const ext = /\.(png|jpeg|jpg|webp|gif)$/i.exec(loc.path)?.[1]?.toLowerCase()
  if (!ext) return {}
  const info = await kettu.call('files.stat', loc)
  if (!info || info.kind !== 'file' || !info.size || info.size > 524288) return {}
  const bytes = await kettu.call('files.read', { ...loc, as: 'base64', length: 524288 })
  if (!bytes.base64 || bytes.nextOffset !== null) return {}
  return { url: 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + bytes.base64 }
}

/** @param {Location} at */
async function currentVersion(at) {
  return (await kettu.call('files.read', { ...at, as: 'base64', length: 4 })).version
}
// The paste handler rasterizes images locally. No name or destination from the page.
/** @param {Location} at @param {Message} m */
async function addImage(at, m) {
  const b = m.base64
  if (
    typeof b !== 'string' ||
    b.length > 699052 ||
    b.length % 4 !== 0 ||
    !b.startsWith('iVBORw0KGgo') ||
    b.length < 44 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(b) ||
    (b.length / 4) * 3 - (b.endsWith('==') ? 2 : b.endsWith('=') ? 1 : 0) > 524288
  )
    throw Error('invalid')
  if (!m.version || (await currentVersion(at)) !== m.version) throw Error('conflict')
  const src = 'assets/light-' + (await kettu.call('random.bytes', 12)) + '.png'
  const path = at.path.slice(0, at.path.lastIndexOf('/') + 1) + src
  await kettu.call('files.write', { ...at, path, mode: 'create', base64: b })
  return { src }
}
/** @param {Position} m */
function position(m) {
  const top = Number.isFinite(m.top) ? Math.max(0, Math.min(m.top || 0, 10000000)) : 0
  const hashes = m.hashes
  if (
    !Array.isArray(hashes) ||
    hashes.length > 2048 ||
    !hashes.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 4294967295)
  )
    return { top }
  const anchor = m.anchor ?? -1,
    offset = m.offset ?? 0
  return {
    top,
    hashes,
    anchor: Number.isInteger(anchor) && anchor >= 0 && anchor < hashes.length ? anchor : -1,
    offset: Number.isFinite(offset) ? Math.min(1000000, Math.max(-1000000, offset)) : 0,
  }
}

/** @param {string} key @returns {Promise<Note[]>} */
async function notesFor(key) {
  const value = await kettu.call('storage.get', 'notes:' + key)
  return Array.isArray(value) ? value : []
}
/** @param {string} path @param {Note[]} notes @param {string} locale */
function formatted(path, notes, locale) {
  const pending = notes.filter((n) => !n.done)
  if (!pending.length) return ''
  const lead = zh(locale) ? '请根据以下批注修改文件 ' : 'Please apply these editorial notes to '
  const quote = zh(locale) ? '原文' : 'Passage',
    label = zh(locale) ? '批注' : 'Note'
  return (
    lead +
    JSON.stringify(path) +
    '\n\n' +
    pending
      .map(
        (n, i) =>
          i +
          1 +
          '. ' +
          quote +
          ' ' +
          JSON.stringify(n.quote) +
          '\n   ' +
          label +
          ' ' +
          n.body +
          (n.replies || [])
            .map((r) => '\n   ' + (zh(locale) ? '回复 ' : 'Reply ') + r.body)
            .join(''),
      )
      .join('\n\n') +
    '\n'
  )
}
/** @param {string} key @param {Message} m */
async function updateNotes(key, m) {
  const notes = await notesFor(key)
  if (m.op === 'note') {
    const n = m.note
    if (
      !n ||
      typeof n.quote !== 'string' ||
      !n.quote.trim() ||
      n.quote.length > 1800 ||
      typeof n.body !== 'string' ||
      !n.body.trim() ||
      n.body.length > 2000
    )
      throw Error('invalid')
    if (n.uid) {
      const found = notes.find((x) => x.uid === n.uid)
      if (!found) throw Error('missing')
      found.body = n.body.trim()
      found.edited = Date.now()
    } else {
      notes.push({
        uid: await kettu.call('random.bytes', 12),
        quote: n.quote,
        body: n.body.trim(),
        before: String(n.before || '').slice(-28),
        after: String(n.after || '').slice(0, 28),
        done: false,
        created: Date.now(),
      })
    }
  } else {
    const index = notes.findIndex((x) => x.uid === m.uid)
    if (index < 0) throw Error('missing')
    const thread = notes[index]
    if (m.op === 'repin') {
      const n = m.note
      if (!n || typeof n.quote !== 'string' || !n.quote.trim() || n.quote.length > 1800)
        throw Error('invalid')
      thread.quote = n.quote
      thread.before = String(n.before || '').slice(-28)
      thread.after = String(n.after || '').slice(0, 28)
    } else if (m.op === 'reply') {
      if (typeof m.text !== 'string' || !m.text.trim() || m.text.length > 2000)
        throw Error('invalid')
      if (!thread.replies) thread.replies = []
      if (m.replyId) {
        const current = thread.replies.find((r) => r.uid === m.replyId)
        if (!current) throw Error('missing')
        current.body = m.text.trim()
        current.edited = Date.now()
      } else {
        if (thread.done) throw Error('resolved')
        thread.replies.push({
          uid: await kettu.call('random.bytes', 12),
          body: m.text.trim(),
          created: Date.now(),
        })
      }
    } else if (m.op === 'remove') {
      if (m.replyId) {
        const i = thread.replies?.findIndex((r) => r.uid === m.replyId) ?? -1
        if (i < 0) throw Error('missing')
        thread.replies?.splice(i, 1)
      } else notes.splice(index, 1)
    } else if (m.op === 'resolve') thread.done = m.done === true
    else throw Error('invalid')
  }
  if (notes.length > 100 || JSON.stringify(notes).length > 40000) throw Error('noteLimit')
  if (notes.length) await kettu.call('storage.set', 'notes:' + key, notes)
  else await kettu.call('storage.delete', 'notes:' + key)
  return notes
}
/** @param {string|null|undefined} session @param {string|null|undefined} project */
function target(session, project) {
  if (session) return 'session/' + session
  return project ? 'project/' + project : null
}
/** @param {Location} at @param {Request} req */
function destination(at, req) {
  const session = req.context?.session
  const project = session?.projectKey || req.context?.project?.projectKey
  if ('session' in at) {
    if (session && session.id !== at.session) return null
    return target(at.session, null)
  }
  if (project && project !== at.project) return null
  return target(session?.id, at.project)
}

// Use the location supplied by the file slot. The web view cannot choose a
// project, a session, a storage key, or a path to write to.
/** @param {Request} req @param {Message} m @param {Location} at */
async function act(req, m, at) {
  if (m.op === 'probe') return { version: await currentVersion(at) }
  if (m.op === 'follow') {
    const link = relativeFile(at, m.src)
    if (!link || !markdown.test(link.path)) throw Error('invalid')
    const { text } = await readDocument(link)
    return { text, path: link.path, same: link.path === at.path }
  }
  if (m.op === 'pasteImage') return addImage(at, m)
  const key = await keyOf(
    JSON.stringify([
      'project' in at ? 'project' : 'session',
      'project' in at ? at.project : at.session,
      at.path,
    ]),
  )
  const dest = destination(at, req)
  const draftKey = 'draft:' + key
  const historyKey = 'scroll:' + key
  if (m.op === 'remember') {
    if (!m.version || typeof m.version !== 'string') throw Error('invalid')
    const prev = /** @type {(Position & {version:string})|null} */ (
      await kettu.call('storage.get', historyKey)
    )
    if (prev?.version !== m.version && (await currentVersion(at)) !== m.version) return {}
    const pos = position(m)
    await kettu.call('storage.set', historyKey, {
      ...(prev?.version === m.version ? prev : {}),
      ...pos,
      version: m.version,
    })
    return {}
  }
  if (['note', 'reply', 'repin', 'resolve', 'remove', 'stage'].includes(m.op)) {
    const notes = m.op === 'stage' ? await notesFor(key) : await updateNotes(key, m)
    if (dest)
      await kettu.call('storage.set', 'insert:' + (await keyOf(dest)), {
        key,
        path: at.path,
        when: Date.now(),
      })
    return { notes }
  }
  if (m.op === 'export') return { text: formatted(at.path, await notesFor(key), req.locale) }
  if (m.op === 'readCopy' || m.op === 'forgetCopy') {
    if (!m.copyId || !/^\d{13}-[a-f0-9]{24}$/.test(m.copyId)) throw Error('invalid')
    const copyKey = 'copy:' + key + ':' + m.copyId
    const copy = /** @type {Draft|null} */ (await kettu.call('storage.get', copyKey))
    if (!copy) throw Error('draftConflict')
    if (m.op === 'readCopy') return copy
    if (!m.rev || m.rev !== copy.rev) throw Error('draftConflict')
    await kettu.call('storage.delete', copyKey)
    return { copies: await copiesFor(key) }
  }
  let draft = /** @type {Draft|null} */ (await kettu.call('storage.get', draftKey))
  if (m.op === 'open') {
    const doc = await readDocument(at)
    const pos = /** @type {(Position & {version:string})|null} */ (
      await kettu.call('storage.get', historyKey)
    )
    if (draft && draft.text === doc.text) await kettu.call('storage.delete', draftKey)
    return {
      ...doc,
      writer: Date.now() + '-' + (await kettu.call('random.bytes', 12)),
      copies: await copiesFor(key),
      rev: draft && draft.text !== doc.text ? draft.rev : null,
      match: draft?.version === doc.version,
      notes: await notesFor(key),
      writable: true,
      canInsert: !!dest,
      top: pos?.top || 0,
      position: pos,
      path: at.path,
    }
  }
  // A delayed acknowledgement must not make a tab race against itself. An editor opened
  // later in the same frame gets a new writer id. Legacy frames can still use their revision.
  const writer = m.writer && /^\d{13}-[a-f0-9]{24}$/.test(m.writer) ? m.writer : null
  const owner = writer ? JSON.stringify([req.frame, writer]) : req.frame
  const writing = m.op === 'draft' || m.op === 'commit'
  const mine =
    (writing || m.op === 'reset') && draft && draft.owner === owner && draft.version === m.version
  const stale = !mine && (m.rev ?? null) !== (draft?.rev ?? null)
  if (writing && writer) {
    const copyKey = 'copy:' + key + ':' + writer
    // Once branched, this window stays separate even when the other window clears its draft.
    if (stale || (await kettu.call('storage.get', copyKey))) {
      const text = checkText(m)
      const rev = await kettu.call('random.bytes', 16)
      await kettu.call('storage.set', copyKey, { rev, text, version: m.version, owner })
      return { error: 'draftConflict', copyId: writer }
    }
  }
  if (stale) throw Error('draftConflict')
  if (m.op === 'reset') {
    if (draft) await kettu.call('storage.delete', draftKey)
    return {}
  }
  if (writing) {
    const text = checkText(m)
    if (!m.version) throw Error('invalid')
    const rev = await kettu.call('random.bytes', 16)
    draft = { rev, text, version: m.version, owner }
    await kettu.call('storage.set', draftKey, draft)
    if (m.op === 'draft') return { rev }
  }
  if (!draft) throw Error('draftConflict')
  if (m.op === 'restore') return draft
  if (m.op === 'forget') {
    await kettu.call('storage.delete', draftKey)
    return {}
  }
  if ((m.op !== 'save' && m.op !== 'commit') || !m.version || draft.version !== m.version)
    throw Error('invalid')
  let saved
  try {
    saved = await kettu.call('files.write', { ...at, text: draft.text, version: draft.version })
  } catch (error) {
    // Distinguish a stale, deleted or moved file from a permission error.
    const head = await kettu
      .call('files.read', { ...at, length: 4, as: 'base64' })
      .catch(() => null)
    // The draft is durable even if the file did not accept it. Return the *new* revision.
    return {
      error: !head || head.version !== draft.version ? 'conflict' : 'failed',
      rev: draft.rev,
    }
  }
  // An interrupted clean-up is also handled at open by comparing the text.
  await kettu.call('storage.delete', draftKey).catch(() => {})
  await kettu
    .call('storage.set', historyKey, { ...position(m), version: saved.version })
    .catch(() => {})
  return { version: saved.version }
}
/** @param {PreviewFile | undefined} file @param {string} locale @param {string} reason */
function readOnly(file, locale, reason) {
  if (!file) return {}
  const text = (file.text ?? '').slice(0, 140000)
  const cut = file.cut || file.text === undefined || text !== file.text || reason === 'tooLarge'
  const warning = cut
    ? zh(locale)
      ? '内容超过预览范围，可能只显示开头。请在原生源码里打开。'
      : 'Preview may be truncated. Open the original source.'
    : zh(locale)
      ? '缺少可写的项目位置或无法完整读取。仅显示预览。'
      : 'No writable location or incomplete read. Preview only.'
  return { writable: false, text, warning }
}
// Events arrive in order, but Kettu does not wait for one handler before the
// next. Serialize draft and note mutations, not the optional image reads.
let queue = Promise.resolve()
kettu.on('ui.message', async (req) => {
  if (req.view !== 'reader') return
  const file =
    req.subject?.slot === 'file.preview' && req.subject.id === 'md' ? req.subject.file : undefined
  const m = /** @type {Message} */ (req.message)
  if (!m || !Number.isSafeInteger(m.id) || typeof m.op !== 'string') return
  const at = file?.at
  const run = async () => {
    let result
    try {
      if (!at || !markdown.test(at.path) || !markdown.test(file?.name || ''))
        throw Error('readonly')
      result = m.op === 'picture' ? await picture(at, m.src, m.from) : await act(req, m, at)
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'failed'
      const code = ['conflict', 'draftConflict', 'tooLarge', 'readonly', 'noteLimit'].includes(
        reason,
      )
        ? reason
        : 'failed'
      result = m.op === 'open' ? readOnly(file, req.locale, code) : { error: code }
    }
    await kettu.call('ui.postMessage', { ...result, id: m.id }, { frame: req.frame })
  }
  if (m.op === 'picture') return run()
  const next = queue.then(run)
  queue = next.catch(() => {})
  await next
})

kettu.on('slot.run', async (req) => {
  const menu = req.slot === 'menu.item' && req.in === 'composer' && req.id === 'insert-notes'
  const button = req.slot === 'composer.action' && req.id === 'insert-notes-button'
  if (!menu && !button) return
  await queue
  // A file opened outside the context of a session has only a project. Never
  // use the latest note across all projects as a fallback.
  const targets = [
    target(req.session?.id, null),
    target(null, req.session?.projectKey || req.project?.projectKey),
  ]
  /** @type {Staged|null} */
  let staged = null
  for (const dest of targets) {
    if (!dest) continue
    const candidate = /** @type {Staged|null} */ (
      await kettu.call('storage.get', 'insert:' + (await keyOf(dest)))
    )
    // Prefer an explicit session even when a different file was opened more recently.
    if (candidate) {
      staged = candidate
      break
    }
  }
  const text = staged ? formatted(staged.path, await notesFor(staged.key), req.locale) : ''
  if (!text)
    return {
      notice: zh(req.locale)
        ? '请先在轻阅打开这篇文章的待处理批注。'
        : 'Open the file’s pending notes in Light Read first.',
    }
  return { insert: '\n' + text }
})

kettu.on('view.data', (req) => {
  const file = req.subject?.file
  if (!file)
    return {
      title: zh(req.locale) ? '从文件树打开 Markdown' : 'Open Markdown from Files',
      body: zh(req.locale)
        ? '打开一篇 .md，在文件顶部预览菜单里选「轻阅」。单击正文改字，选中句子加批注。'
        : 'Choose Light Read in the file preview menu. Click to edit or select a passage to comment.',
    }
  const body = (file.text || '').slice(0, 19500)
  const limited = file.cut || body !== file.text
  return {
    title: file.name.slice(0, 120),
    body: body + (limited ? '\n\n…' : ''),
    subtitle: zh(req.locale) ? '只读预览 · 可在桌面端轻阅编辑' : 'Read only · Edit on desktop',
  }
})
