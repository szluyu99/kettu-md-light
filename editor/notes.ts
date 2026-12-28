import type { EditorView } from '@milkdown/kit/prose/view'
import type { Anchor, Note, NoteAction, Reply, Requests } from './protocol.js'
type Thread = Note | (Anchor & { uid?: never; done?: never; replies?: never })
import { $, ask, button, failure, t, toast } from './ui.js'
import { refreshOutline, outlineChanged } from './outline.js'
import { bindSelection, hideSelection } from './selection.js'
import { showPins, positionThread } from './pins.js'

let notes: Note[] = [],
  available = false,
  canInsert = false,
  mode = '',
  resolved = false
let current: Thread | null = null,
  editing: string | null = null,
  busy = false,
  pinTimer: number
const drafts = new Map<string, string>()
const active = () => notes.filter((n) => !n.done)
const deleteDialog = $('deleteNote'),
  pop = $('commentPop'),
  field = $('body')
const number = (n: Note) => notes.findIndex((item) => item.uid === n.uid) + 1
const key = () =>
  current?.uid ? current.uid + '-' + (editing || 'reply') : JSON.stringify(current)
function span(cls: string, text: string | number) {
  const el = document.createElement('span')
  el.className = cls
  el.textContent = String(text)
  return el
}
function action(symbol: string, label: string, run: () => void) {
  const el = button(symbol, run, 'smallAction')
  el.setAttribute('aria-label', label)
  el.title = label
  return el
}

export function loadNotes(items: Note[], writable: boolean, insert: boolean) {
  notes = items
  available = writable
  canInsert = insert
  resolved = false
  drafts.clear()
  hideSelection()
  closeThread()
  $('comments').hidden = !available
}
function repaint() {
  clearTimeout(pinTimer)
  showPins(notes, openThread)
}
function stash() {
  if (!current) return
  if (field.value.trim()) drafts.set(key(), field.value)
  else drafts.delete(key())
}
function closeThread(keep = true) {
  if (busy) return
  if (keep) stash()
  current = editing = null
  field.value = ''
  pop.hidden = true
  $('form').hidden = true
  positionThread(null)
}
function closeDrawer() {
  mode = ''
  $('drawer').hidden = true
  for (const id of ['comments', 'outline']) $(id).setAttribute('aria-expanded', 'false')
}
export function closePanel() {
  hideSelection()
  if (current) {
    closeThread()
    return
  }
  closeDrawer()
}
export function drawer(kind: 'notes' | 'toc', force = false) {
  if (busy) return
  if (!force && mode === kind) {
    closeDrawer()
    return
  }
  if (kind === 'notes' && !available) return
  closeThread()
  hideSelection()
  mode = kind
  $('drawerTitle').textContent = kind === 'toc' ? t('目录', 'Contents') : t('评论', 'Comments')
  $('drawer').hidden = false
  $('toc').hidden = kind !== 'toc'
  $('notebook').hidden = kind !== 'notes'
  $('comments').setAttribute('aria-expanded', String(kind === 'notes'))
  $('outline').setAttribute('aria-expanded', String(kind === 'toc'))
  $('drawer').scrollTop = 0
  if (kind === 'toc') refreshOutline(closeDrawer)
  else if (active().length && canInsert) ask('stage').catch((e) => toast(failure(e)))
}
function startComment(anchor: Anchor) {
  if (!anchor || busy) return
  window.getSelection()?.removeAllRanges()
  const existing = active().find((n) =>
    (['quote', 'before', 'after'] as const).every((k) => n[k] === anchor[k]),
  )
  openThread(existing || anchor)
}
function openThread(note: Thread, edit: string | null = null, focus = true) {
  if (busy) return
  if (current?.uid && current.uid === note.uid && !edit && !editing && focus) {
    closeThread()
    return
  }
  stash()
  hideSelection()
  closeDrawer()
  current = note
  editing = edit
  pop.hidden = false
  const draft = note.uid === undefined
  pop.classList.toggle('new', draft)
  $('quote').textContent = note.quote
  $('quote').title = note.quote
  const controls = $('threadActions')
  controls.replaceChildren()
  if (!draft) {
    const n = number(note)
    $('threadNumber').textContent = String(n)
    const cycle = notes.filter((item) => item.done === note.done)
    if (cycle.length > 1) {
      const i = cycle.indexOf(note)
      const step = (offset: number) => openThread(cycle[(i + offset + cycle.length) % cycle.length])
      controls.append(
        action('↑', t('上一条', 'Previous'), () => step(-1)),
        action('↓', t('下一条', 'Next'), () => step(1)),
      )
    }
    controls.append(
      action(
        note.done ? '↶' : '✓',
        note.done ? t('重新打开', 'Reopen') : t('解决评论', 'Resolve comment'),
        () => toggle(note),
      ),
    )
  }
  controls.append(action('×', t('关闭评论', 'Close comment'), () => closeThread()))
  const list = $('messages')
  list.replaceChildren()
  if (!draft) {
    for (const item of [note, ...(note.replies || [])]) {
      const msg = document.createElement('div')
      msg.className = 'message'
      const header = document.createElement('div')
      const title = span('author', t('我', 'Me'))
      const when = item.edited || item.created
      const stamp = when
        ? new Date(when).toLocaleString(document.documentElement.lang, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : ''
      header.append(
        title,
        span('stamp', stamp + (item.edited ? t(' · 已编辑', ' · Edited') : '')),
        action('✎', t('编辑', 'Edit'), () => openThread(note, item.uid)),
        deleteButton(note, item === note ? undefined : item),
      )
      const body = document.createElement('p')
      body.textContent = item.body
      msg.append(header, body)
      list.append(msg)
    }
  }
  const message =
    edit && !draft ? [note, ...(note.replies || [])].find((item) => item.uid === edit) : null
  field.value = drafts.get(key()) ?? message?.body ?? ''
  $('form').hidden = !!note.done && !edit
  $('cancel').hidden = !edit && !draft
  field.placeholder = edit
    ? t('修改评论…', 'Edit comment…')
    : draft
      ? t('写评论…', 'Write a comment…')
      : t('回复…', 'Reply…')
  field.setAttribute('aria-label', field.placeholder.replace('…', ''))
  field.rows = draft || edit ? 2 : 1
  $('add').textContent = edit
    ? t('保存', 'Save')
    : draft
      ? t('评论', 'Comment')
      : t('回复', 'Reply')
  $('add').title = t('回车提交，Shift + 回车换行', 'Enter to submit, Shift + Enter for a new line')
  sizeField()
  positionThread(note)
  list.scrollTop = list.scrollHeight
  if (focus && !$('form').hidden) field.focus({ preventScroll: true })
}
function sizeField() {
  field.style.height = 'auto'
  field.style.height = Math.min(145, field.scrollHeight + 2) + 'px'
  $('add').disabled = busy || !field.value.trim()
}
function toggle(note: Note) {
  change('resolve', { uid: note.uid, done: !note.done })
}
function deleteButton(note: Note, reply?: Reply) {
  const remove = button(
    t('删除', 'Delete'),
    () => {
      if (busy || deleteDialog.open) return
      $('deleteTitle').textContent = reply
        ? t('删除这条回复？', 'Delete this reply?')
        : t('删除这条评论？', 'Delete this comment?')
      $('deletePreview').textContent = (reply ?? note).body
      $('deleteHint').textContent = reply
        ? t('仅删除这条回复，无法恢复。', 'Only this reply will be permanently deleted.')
        : note.replies?.length
          ? t(
              '评论和所有回复都将永久删除。',
              'This will permanently delete the comment and all replies.',
            )
          : t('删除后无法恢复。', 'This cannot be undone.')
      deleteDialog.returnValue = ''
      deleteDialog.addEventListener(
        'close',
        () => {
          $('deletePreview').textContent = ''
          if (deleteDialog.returnValue !== 'delete') return
          if (reply) change('remove', { uid: note.uid, replyId: reply.uid }, note.uid)
          else change('remove', { uid: note.uid })
        },
        { once: true },
      )
      deleteDialog.showModal()
    },
    'deleteAction',
  )
  remove.setAttribute('aria-haspopup', 'dialog')
  remove.title = reply ? t('删除回复', 'Delete reply') : t('删除整个讨论', 'Delete thread')
  remove.setAttribute('aria-label', remove.title)
  return remove
}
async function change<K extends NoteAction>(op: K, fields: Requests[K][0], openId?: string) {
  if (busy) return
  busy = true
  field.readOnly = true
  $('add').disabled = true
  try {
    const prev = notes
    const result = await ask(op, fields)
    notes = result.notes
    if ((op === 'note' || op === 'reply') && current) drafts.delete(key())
    else stash()
    if (op === 'remove' && 'uid' in fields) {
      if ('replyId' in fields && fields.replyId) {
        drafts.delete(fields.uid + '-' + fields.replyId)
        toast(t('回复已删除', 'Reply deleted'))
      } else {
        for (const id of drafts.keys()) if (id.startsWith(fields.uid + '-')) drafts.delete(id)
        toast(t('评论已删除', 'Comment deleted'))
      }
    }
    busy = false
    closeThread(false)
    refresh()
    const next =
      openId === 'new'
        ? notes.find((n) => !prev.some((old) => old.uid === n.uid))
        : notes.find((n) => n.uid === openId)
    if (next) openThread(next, null, false)
    if (op === 'resolve' && 'done' in fields)
      toast(
        fields.done ? t('评论已解决', 'Comment resolved') : t('评论已重新打开', 'Comment reopened'),
      )
  } catch (e) {
    toast(failure(e))
  } finally {
    busy = false
    field.readOnly = false
    sizeField()
  }
}
function renderNotes() {
  const count = active().length
  $('count').textContent = String(count)
  $('count').hidden = !count
  $('openTab').textContent = t('未解决', 'Open') + ' ' + count
  $('doneTab').textContent = t('已解决', 'Resolved') + ' ' + (notes.length - count)
  $('openTab').setAttribute('aria-pressed', String(!resolved))
  $('doneTab').setAttribute('aria-pressed', String(resolved))
  const list = $('entries')
  list.replaceChildren()
  for (const n of notes.filter((item) => item.done === resolved)) {
    const row = document.createElement('div')
    row.className = 'note'
    const read = button('', () => openThread(n), 'readThread')
    read.append(span('index', number(n)), span('excerpt', n.quote), span('entryBody', n.body))
    row.append(read)
    const foot = document.createElement('div')
    foot.className = 'threadFoot'
    if (n.replies?.length) foot.append(span('replies', n.replies.length + t(' 条回复', ' replies')))
    foot.append(
      deleteButton(n),
      button(
        n.done ? t('重新打开', 'Reopen') : t('解决', 'Resolve'),
        () => toggle(n),
        'resolveAction',
      ),
    )
    row.append(foot)
    list.append(row)
  }
  if (!list.childElementCount)
    list.append(
      span(
        'noNotes',
        resolved
          ? t('暂无已解决的评论', 'No resolved comments')
          : t('选中文字，点「评论」。', 'Select a passage and choose Comment.'),
      ),
    )
}
export function documentChanged() {
  outlineChanged(closeDrawer)
  clearTimeout(pinTimer)
  if (notes.length) pinTimer = setTimeout(repaint, 150)
}
export function refresh() {
  refreshOutline(closeDrawer)
  repaint()
  renderNotes()
}
export function bindNotes(getView: () => EditorView | undefined, canAnnotate: () => boolean) {
  bindSelection(getView, canAnnotate, startComment)
  document.addEventListener('pointerdown', (e) => {
    if (
      current &&
      !deleteDialog.open &&
      e.target instanceof Element &&
      !pop.contains(e.target) &&
      !e.target.closest('.pin')
    )
      closeThread()
  })
  $('openTab').onclick = () => {
    resolved = false
    renderNotes()
  }
  $('doneTab').onclick = () => {
    resolved = true
    renderNotes()
  }
  $('cancel').onclick = () => {
    if (busy) return
    drafts.delete(key())
    const old = current
    closeThread(false)
    if (old?.uid) openThread(old, null, false)
  }
  field.oninput = sizeField
  field.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      $('add').click()
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      closeThread()
    }
  }
  $('add').onclick = () => {
    const body = field.value.trim()
    if (!body || !current || busy) return
    if (!current.uid || editing === current.uid)
      change('note', { note: { ...current, body } }, current.uid || 'new')
    else
      change('reply', { uid: current.uid, replyId: editing || undefined, text: body }, current.uid)
  }
  $('cancelDelete').onclick = () => deleteDialog.close()
  $('confirmDelete').onclick = () => deleteDialog.close('delete')
}
