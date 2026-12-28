import type { KettuPage } from '@kettuai/plugin-api'
export interface Anchor {
  quote: string
  before: string
  after: string
}
export interface Reply {
  uid: string
  body: string
  created?: number
  edited?: number
}
export interface Note extends Anchor, Reply {
  done: boolean
  replies?: Reply[]
}
export interface Position {
  top: number
  anchor: number
  offset: number
  hashes?: number[]
  version?: string
}
export interface OpenFile {
  text: string
  writable: boolean
  version: string
  path: string
  writer: string
  rev: string | null
  notes: Note[]
  canInsert: boolean
  copies: string[]
  top: number
  position?: Position
  match?: boolean
  warning?: string
}
type Draft = { text: string; rev: string; version: string }
type DocumentBase = { version: string; rev: string | null; writer: string }
type Write = DocumentBase & { text: string }
type NoteResult = { notes: Note[] }
export interface Requests {
  open: [undefined, OpenFile]
  probe: [undefined, { version: string }]
  remember: [Position & { version: string }, unknown]
  follow: [{ src: string }, { same: boolean; text: string; path: string }]
  picture: [{ src: string; from?: string }, { url?: string }]
  pasteImage: [{ base64: string; version: string }, { src: string }]
  draft: [Write, { rev: string }]
  commit: [Write & Position, { version: string }]
  reset: [DocumentBase, unknown]
  restore: [{ rev: string | null }, Draft]
  forget: [{ rev: string | null }, unknown]
  readCopy: [{ copyId: string }, Draft]
  forgetCopy: [{ copyId: string; rev: string }, { copies: string[] }]
  stage: [undefined, NoteResult]
  export: [undefined, { text: string }]
  note: [{ note: Anchor & { uid?: string; body: string } }, NoteResult]
  reply: [{ uid: string; replyId?: string; text: string }, NoteResult]
  repin: [{ uid: string; note: Anchor }, NoteResult]
  resolve: [{ uid: string; done: boolean }, NoteResult]
  remove: [{ uid: string; replyId?: string }, NoteResult]
}
export type NoteAction = 'note' | 'reply' | 'repin' | 'resolve' | 'remove'
export class RequestError extends Error {
  constructor(
    message: string,
    readonly rev?: string,
    readonly copyId?: string,
  ) {
    super(message)
  }
}
declare global {
  interface Window {
    kettu?: KettuPage & { quoteSelection?: () => boolean }
  }
}
