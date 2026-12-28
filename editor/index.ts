import { Writer } from './writing.js'
import { RequestError, type OpenFile } from './protocol.js'
import { $, ask, bridge, button, failure, notice, state, t, toast } from './ui.js'
import { makeDocument } from './editor.js'
import { bindLinks } from './links.js'
import { pauseReading, remember, snapshot, startReading } from './reading.js'
import { loadNotes, refresh, drawer, closePanel, bindNotes, documentChanged } from './notes.js'

let file: OpenFile,
  writer: Writer,
  editor: Awaited<ReturnType<typeof makeDocument>> | null = null
let editable = false,
  saving = false,
  composing = false,
  dirty = false,
  blocked = false
let draftTimer: number | undefined,
  statusTimer: number | undefined,
  revision = 0,
  renderSeq = 0
const pending = t('草稿已保存', 'Draft saved')
const emptyNotice = () => notice('')
const original = () => button(t('查看草稿', 'See draft'), () => showDraft())
const reload = () => button(t('读取最新文件', 'Reload file'), () => openFile())
function hint(message: string) {
  clearTimeout(statusTimer)
  state(message)
  statusTimer = setTimeout(() => state(''), 1550)
}
function setDirty(value: boolean) {
  if (value && !dirty) pauseReading()
  dirty = value
  $('save').hidden = !value
}
function editingUI(enabled: boolean) {
  editable = enabled && !!editor && file?.writable
  if (editable) editor?.enable()
  else editor?.lock()
}
function listCopies() {
  $('copies').hidden = !file.copies?.length
}
function reportError(e: unknown) {
  listCopies()
  blocked = true
  if (e instanceof Error && (e.message === 'conflict' || e.message === 'draftConflict')) {
    const hintCopy =
      e instanceof RequestError && e.copyId
        ? t(
            '本窗口的修改已单独保存在「保留的副本」。',
            'This window’s changes are in Local copies.',
          )
        : failure(e)
    notice(
      hintCopy,
      button(t('查看当前修改', 'See my changes'), () => showDraft(true)),
      reload(),
    )
  } else
    notice(
      failure(e),
      button(t('查看当前修改', 'See my changes'), () => showDraft(true)),
    )
}
function changed() {
  if (!editable || saving) return
  // Replacing selected text invalidates its comment target. Clear it before a blur can block the write.
  $('popup').hidden = true
  documentChanged()
  revision++
  setDirty(true)
  clearTimeout(draftTimer)
  if (!composing) draftTimer = setTimeout(flush, 230)
}
async function flush() {
  clearTimeout(draftTimer)
  if (!editor || !editable || saving || composing || editor.composing() || !dirty) return
  const current = writer,
    ticket = revision
  try {
    const result = await current.draft(editor.text())
    if (current !== writer || saving || ticket !== revision || result === 'superseded') return
    if (result === 'clean') {
      setDirty(false)
      state('')
      if (blocked) {
        blocked = false
        emptyNotice()
      }
      startReading(editor, file, hint, null)
    } else hint(pending)
  } catch (err) {
    if (current === writer && ticket === revision && !saving) {
      state(
        err instanceof RequestError && err.copyId
          ? t('已保留副本', 'Copy saved')
          : t('草稿保存失败', 'Draft not saved'),
      )
      reportError(err)
    }
  }
}
async function save() {
  if (!editor || !editable || !dirty || saving || composing || editor.composing()) return
  clearTimeout(draftTimer)
  clearTimeout(statusTimer)
  revision++
  saving = true
  $('save').disabled = true
  try {
    const text = editor.text()
    state(t('保存中…', 'Saving…'))
    editor.lock()
    await writer.commit(text, snapshot(editor))
    setDirty(false)
    blocked = false
    emptyNotice()
    hint(t('已保存', 'Saved'))
    refresh()
    startReading(editor, file, hint, null)
  } catch (e) {
    state(t('未写回', 'Not saved'))
    reportError(e)
  } finally {
    saving = false
    $('save').disabled = false
    if (editable) editor?.enable()
  }
}
function leave() {
  remember()
  if (blocked || !$('form').hidden || $('recovery').open || !$('linkForm').hidden) {
    flush()
    return
  }
  save()
}
async function render(text: string) {
  if (editor) {
    await editor.destroy()
    editor = null
  }
  $('article').replaceChildren()
  $('article').hidden = false
  $('plain').hidden = true
  try {
    editor = await makeDocument(text, changed, { getVersion: () => file.version })
    bindLinks(editor.dom)
    editor.dom.addEventListener('compositionstart', () => {
      composing = true
      clearTimeout(draftTimer)
    })
    editor.dom.addEventListener('compositionend', () => {
      composing = false
      changed()
    })
  } catch (e) {
    $('article').hidden = true
    $('meta').hidden = true
    $('plain').textContent = text
    $('plain').hidden = false
    file.writable = false
    notice(
      t(
        '此文档无法安全排版，已切换到只读源码。',
        'Showing source only because this file could not be rendered safely.',
      ),
    )
  }
  $('page').hidden = false
  $('tools').hidden = false
  editingUI(!file.rev)
  refresh()
}
async function resume() {
  try {
    const restored = await ask('restore', { rev: file.rev })
    if (restored.version !== file.version) {
      await showDraft()
      return
    }
    await render(restored.text)
    if (editor) {
      emptyNotice()
      editingUI(true)
      setDirty(true)
      hint(pending)
    }
  } catch (e) {
    notice(failure(e), reload())
  }
}
let inspected: { copyId: string; rev: string } | null = null
let inspectTicket = 0
async function showDraft(live = false, copyId?: string) {
  const ticket = ++inspectTicket
  const select = $('copySelect')
  try {
    $('forget').disabled = true
    inspected = null
    let text: string
    if (copyId) {
      const saved = await ask('readCopy', { copyId })
      if (ticket !== inspectTicket) return
      inspected = { copyId, rev: saved.rev }
      text = saved.text
      select.replaceChildren(
        ...file.copies.map(
          (id, i) =>
            new Option(
              t('副本 ', 'Copy ') +
                (i + 1) +
                ' · ' +
                new Date(Number(id.split('-')[0])).toLocaleString(),
              id,
            ),
        ),
      )
      select.value = copyId
    } else if (live) {
      text = editor?.preview() ?? ''
    } else text = (await ask('restore', { rev: file.rev })).text
    if (ticket !== inspectTicket) return
    select.hidden = !copyId
    $('draftText').value = text
    $('recoverTitle').textContent = copyId
      ? t('保留的副本', 'Local copies')
      : live
        ? t('当前修改', 'Current changes')
        : t('保留的草稿', 'Saved draft')
    $('recoverHelp').textContent = t(
      '复制需要保留的文字，再与最新正文合并。',
      'Copy what you want to keep before merging with the latest file.',
    )
    $('forget').hidden = live
    $('forget').disabled = !!copyId && copyId === file.writer && dirty
    $('forget').textContent = copyId ? t('删除副本', 'Delete copy') : t('删除草稿', 'Delete draft')
    $('forget').dataset.confirm = ''
    if (!$('recovery').open) $('recovery').showModal()
    $('draftText').select()
  } catch (e) {
    if (ticket === inspectTicket) {
      $('recovery').close()
      toast(failure(e))
    }
  }
}
$('copies').onclick = () => showDraft(false, file.copies[0])
$('copySelect').onchange = () => showDraft(false, $('copySelect').value)
$('back').onclick = () => {
  ++inspectTicket
  $('recovery').close()
}
$('forget').onclick = async () => {
  if (!$('forget').dataset.confirm) {
    $('forget').dataset.confirm = 'yes'
    $('forget').textContent = t('确认删除', 'Confirm delete')
    return
  }
  try {
    if (inspected) {
      const { copies } = await ask('forgetCopy', inspected)
      file.copies = copies
      listCopies()
      $('recovery').close()
      return
    }
    await ask('forget', { rev: file.rev })
    $('recovery').close()
    await openFile()
  } catch (e) {
    toast(failure(e))
  }
}
async function openFile() {
  if (saving || composing || editor?.composing()) return
  // Don't replace a dirty editor until this exact text has a durable home.
  if (editor && dirty) {
    clearTimeout(draftTimer)
    saving = true
    editor.lock()
    try {
      await writer.draft(editor.text(), true)
    } catch (error) {
      reportError(error)
      if (editable) editor.enable()
      return
    } finally {
      saving = false
    }
  }
  const generation = ++renderSeq
  pauseReading()
  clearTimeout(draftTimer)
  editable = false
  blocked = false
  setDirty(false)
  composing = false
  closePanel()
  emptyNotice()
  $('loading').hidden = false
  $('loading').textContent = t('正在打开文稿…', 'Opening document…')
  $('page').hidden = true
  $('tools').hidden = true
  try {
    const data = await ask('open')
    if (generation !== renderSeq) return
    if (typeof data.text !== 'string') throw new Error('nofile')
    file = data
    writer = new Writer(file)
    listCopies()
    loadNotes(data.notes || [], data.writable, data.canInsert)
    await render(data.text)
    $('loading').hidden = true
    if (file.rev && file.writable) {
      if (data.match)
        notice(
          t('有上次未写回的草稿。', 'There is a saved draft.'),
          button(t('恢复编辑', 'Resume'), resume),
          original(),
        )
      else
        notice(
          t('草稿保存后原文件已变化，请手动合并。', 'File changed after drafting. Merge manually.'),
          original(),
        )
    } else if (data.warning) notice(data.warning)
    hint(file.writable ? '' : t('只读', 'Read only'))
    if (file.rev) $('page').scrollTop = data.top || 0
    else startReading(editor, file, hint)
  } catch (e) {
    $('loading').textContent =
      e instanceof Error && e.message === 'nofile'
        ? t(
            '在文件树打开 Markdown，然后在文件顶部选择「轻阅」。',
            'Open Markdown in Files and choose Light Read.',
          )
        : failure(e)
    notice(t('没有打开文件。', 'File not opened.'), reload())
  }
}
// A file slot may be remounted by the host. When it survives, update the live document
// instead. Check again after every await so a keystroke always wins over a late read.
let checking = false
function canRefresh() {
  return (
    !document.hidden &&
    editable &&
    editor &&
    !dirty &&
    !saving &&
    !blocked &&
    !file?.rev &&
    !composing &&
    !editor.composing() &&
    $('popup').hidden &&
    $('commentPop').hidden &&
    !$('deleteNote').open &&
    !$('recovery').open &&
    !$('linked').open &&
    editor.view.state.selection.empty
  )
}
async function checkDisk() {
  if (!editor || checking || !canRefresh()) return
  checking = true
  const current = file,
    version = file.version,
    ticket = revision
  const stillReading = () =>
    current === file && version === file.version && ticket === revision && canRefresh()
  try {
    const head = await ask('probe')
    if (head.version === version || !stillReading()) return
    const next = await ask('open')
    if (!stillReading() || next.version === version || !next.writable || next.rev) return
    const previous = { ...snapshot(editor), version }
    editor.replace(next.text)
    file = next
    writer = new Writer(next)
    listCopies()
    loadNotes(next.notes, next.writable, next.canInsert)
    refresh()
    startReading(editor, file, hint, previous)
  } catch {
    // A writer may temporarily rename the file. Keep the current page and retry.
  } finally {
    checking = false
  }
}
$('save').onclick = save
$('comments').onclick = () => drawer('notes')
$('outline').onclick = () => drawer('toc')
$('close').onclick = closePanel
bindNotes(
  () => editor?.view,
  () => !!editor && !!file?.writable && !saving,
)
document.addEventListener('keydown', (e) => {
  if (e.isComposing || composing || $('recovery').open || $('deleteNote').open) return
  if (e.target instanceof Element && e.target.closest('textarea,input,select')) return
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    save()
    return
  }
  if (e.key === 'Escape') closePanel()
})
// Keep text selection, note typing and IME composition independent from saving.
$('page').addEventListener('click', (e) => {
  if (e.target === $('page') || e.target === $('article')) leave()
})
window.addEventListener('blur', leave)
window.addEventListener('pagehide', leave)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) leave()
  else checkDisk()
})
if (bridge) {
  openFile()
  window.addEventListener('focus', checkDisk)
  setInterval(checkDisk, 5000)
} else
  $('loading').textContent = t(
    '在 Kettu 文件面板里选择「轻阅」来打开 Markdown。',
    'Choose Light Read in Kettu’s Files pane.',
  )
