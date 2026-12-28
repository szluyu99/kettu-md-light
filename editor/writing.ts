import { ask } from './ui.js'
import { RequestError, type OpenFile, type Position } from './protocol.js'

/** One writer per open document. The host serializes messages in their delivery order.
 * Post immediately on blur, even with a draft acknowledgement outstanding. Only the
 * latest request may change the visible revision, including after undo or a reload.
 */
export class Writer {
  private serial = 0
  private durable: string | null = null
  private branched = false
  constructor(readonly file: OpenFile) {}

  private params() {
    const { rev, version, writer } = this.file
    return { version, rev, writer }
  }

  private record(error: unknown, text: string) {
    if (!(error instanceof RequestError)) return
    if (error.rev) this.file.rev = error.rev
    if (error.copyId) {
      this.branched = true
      if (!this.file.copies.includes(error.copyId)) this.file.copies.unshift(error.copyId)
    }
    if (error.rev || error.copyId) this.durable = text
  }

  // Undo must also cancel a draft that is in flight and has not returned its revision.
  async draft(text: string, leaving = false): Promise<'clean' | 'saved' | 'superseded'> {
    const token = ++this.serial
    const file = this.file
    if (!this.branched && text === file.text) {
      await ask('reset', this.params())
      if (token !== this.serial) return 'superseded'
      file.rev = null
      this.durable = null
      return 'clean'
    }
    if (!this.branched && !leaving && this.durable === text) return 'saved'
    this.durable = null
    try {
      const result = await ask('draft', { ...this.params(), text })
      if (token !== this.serial) return 'superseded'
      file.rev = result.rev
      this.durable = text
    } catch (error) {
      if (token !== this.serial) return 'superseded'
      this.record(error, text)
      if (!(leaving && this.durable === text)) throw error
    }
    return 'saved'
  }

  async commit(text: string, position: Position) {
    if (text === this.file.text && !this.branched) {
      await this.draft(text)
      return
    }
    ++this.serial
    this.durable = null
    try {
      const result = await ask('commit', { ...this.params(), text, ...position })
      this.file.version = result.version
      this.file.text = text
      this.file.rev = null
    } catch (error) {
      this.record(error, text)
      throw error
    }
  }
}
