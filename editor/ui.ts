import { RequestError, type Requests } from './protocol.js'

type ElementIds = {
  recovery: HTMLDialogElement
  linked: HTMLDialogElement
  body: HTMLTextAreaElement
  draftText: HTMLTextAreaElement
  exportText: HTMLTextAreaElement
  address: HTMLInputElement
  linkForm: HTMLFormElement
  copySelect: HTMLSelectElement
  save: HTMLButtonElement
  add: HTMLButtonElement
  forget: HTMLButtonElement
}
export function $<K extends string>(id: K): K extends keyof ElementIds ? ElementIds[K] : HTMLElement
export function $(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) throw Error('Missing element ' + id)
  return element
}
export const bridge = window.kettu
const zh = (bridge?.locale || navigator.language).startsWith('zh')
export const t = (cn: string, en: string) => (zh ? cn : en)
document.documentElement.lang = zh ? 'zh-CN' : 'en'
const names: Record<string, string> = {
  quoteSelection: t('提问', 'Ask'),
  notes: t('评论', 'Notes'),
  contents: t('目录', 'Contents'),
  meta: t('文档属性', 'Front matter'),
  annotate: t('评论', 'Comment'),
  applyLink: t('应用', 'Apply'),
  removeLink: t('移除', 'Remove'),
  cancel: t('取消', 'Cancel'),
  add: t('保存评论', 'Save note'),
  copy: t('选中评论文本', 'Select notes'),
  recoverTitle: t('保留的草稿', 'Saved draft'),
  recoverHelp: t(
    '原文件已变化。可以复制下面的草稿，回到最新正文后再合并。',
    'The file changed. Copy the draft below, then merge it into the new text.',
  ),
  back: t('返回', 'Back'),
  forget: t('删除草稿', 'Delete draft'),
  copies: t('保留的副本', 'Local copies'),
  copySelect: t('选择副本', 'Select a copy'),
}
for (const el of document.querySelectorAll<HTMLElement>('[data-i]'))
  el.textContent = names[el.dataset.i!]
for (const [id, name] of Object.entries({
  annotate: names.annotate,
  selectionTools: t('选区工具', 'Selection tools'),
  quoteSelection: names.quoteSelection,
  address: t('链接地址', 'Link URL'),
  cancelLink: names.cancel,
  outline: t('目录', 'Contents'),
  close: t('收起', 'Close'),
  save: t('立即写回原文件', 'Save now'),
  comments: t('查看评论', 'See comments'),
  body: t('评论内容', 'Note text'),
  draftText: names.recoverTitle,
  copySelect: names.copySelect,
  exportText: names.copy,
})) {
  $(id).title = name
  $(id).setAttribute('aria-label', name)
}
$('body').placeholder = t('写下修改意见…', 'Leave feedback…')
export function button(label: string, action: () => void, cls = '') {
  const b = document.createElement('button')
  b.textContent = label
  b.type = 'button'
  b.className = cls
  b.addEventListener('click', action)
  return b
}
let timer: number | undefined
export function toast(message: string) {
  clearTimeout(timer)
  $('toast').textContent = message
  $('toast').hidden = false
  timer = setTimeout(() => {
    $('toast').hidden = true
  }, 3000)
}
export function notice(message: string, ...actions: HTMLElement[]) {
  $('notice').querySelector('span')!.textContent = message
  $('actions').replaceChildren(...actions)
  $('notice').hidden = !message
}
export function state(s: string) {
  $('state').textContent = s
  $('state').title = s
}
let id = 0
const pending = new Map<
  number,
  { resolve: (result: unknown) => void; reject: (error: Error) => void; timeout: number }
>()
bridge?.onMessage((raw) => {
  if (!raw || typeof raw !== 'object' || !('id' in raw) || typeof raw.id !== 'number') return
  const m = raw as { id: number; error?: string; rev?: string; copyId?: string }
  const req = pending.get(m?.id)
  if (!req) return
  clearTimeout(req.timeout)
  pending.delete(m.id)
  if (m.error) req.reject(new RequestError(m.error, m.rev, m.copyId))
  else req.resolve(m)
})
type WithoutArgs = {
  [K in keyof Requests]: Requests[K][0] extends undefined ? K : never
}[keyof Requests]
export function ask<K extends WithoutArgs>(op: K): Promise<Requests[K][1]>
export function ask<K extends Exclude<keyof Requests, WithoutArgs>>(
  op: K,
  fields: Requests[K][0],
): Promise<Requests[K][1]>
export function ask(op: keyof Requests, fields: object = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const ticket = ++id
    const timeout = setTimeout(() => {
      pending.delete(ticket)
      reject(new Error('timeout'))
    }, 25000)
    pending.set(ticket, { resolve, reject, timeout })
    try {
      bridge!.postMessage({ op, id: ticket, ...fields })
    } catch {
      pending.delete(ticket)
      clearTimeout(timeout)
      reject(new Error('transport'))
    }
  })
}
export function failure(e: unknown) {
  const why: Record<string, string> = {
    unsafe: t(
      '原文含有无法完整保留的格式，已暂停写回。请复制修改并用源码编辑。',
      'Cannot preserve this Markdown safely. Copy your changes and edit the source.',
    ),
    conflict: t('磁盘上的文件已变化，已暂停写入。', 'File changed externally. Saving stopped.'),
    draftConflict: t('另一窗口更新了草稿，请先核对。', 'Draft changed in another window.'),
    tooLarge: t(
      '内容超出轻阅可安全写入的大小。请改用源码。',
      'Too large to save safely. Use source mode.',
    ),
    readonly: t('无法定位可写的项目文件。', 'No writable project file.'),
    timeout: t('未收到保存确认，请核对文件。', 'No response. Check the file.'),
    transport: t('内容过大或连接中断。', 'Content too large or disconnected.'),
    noteLimit: t('评论较多，请先清理已处理的条目。', 'Please clear old notes first.'),
  }
  return (
    why[e instanceof Error ? e.message : ''] ||
    t(
      '操作未完成。请检查权限和连接后重试。',
      'Could not complete. Check permissions and connection.',
    )
  )
}
