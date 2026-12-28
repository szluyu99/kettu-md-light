import type { Node as Doc } from '@milkdown/kit/prose/model'
import type { SourceParser } from '@milkdown/kit/core'
import type { MarkdownSource } from '@milkdown/kit/transformer'

// Try the smallest possible rewrite in each changed top-level block. The editor
// has no text nodes for definitions, delimiters or Markdown indentation.
function patchBlock(raw: string, old: string, next: string): string | null {
  if (old === next) return null
  let start = 0,
    tail = 0
  while (start < Math.min(old.length, next.length) && old[start] === next[start]) start++
  while (
    tail < Math.min(old.length, next.length) - start &&
    old.at(-1 - tail) === next.at(-1 - tail)
  )
    tail++
  const cut = old.slice(start, old.length - tail),
    insert = next.slice(start, next.length - tail)
  const left = old.slice(Math.max(0, start - 36), start)
  const right = old.slice(old.length - tail, old.length - tail + 36)
  // Never guess which identical occurrence to replace.
  for (const n of [36, 12, 5, 2, 1, 0]) {
    const before = n ? left.slice(-n) : ''
    const match = before + cut + right.slice(0, n)
    if (!match) continue
    const index = raw.indexOf(match)
    if (index < 0 || raw.indexOf(match, index + 1) >= 0) continue
    const at = index + before.length
    return raw.slice(0, at) + insert + raw.slice(at + cut.length)
  }
  return null
}
function patchBlocks(base: MarkdownSource, doc: Doc) {
  const { blocks, source } = base
  if (!blocks || blocks.length !== doc.childCount || base.doc.childCount !== doc.childCount)
    return null
  const out: string[] = []
  let cursor = 0
  for (let i = 0; i < doc.childCount; i++) {
    const prev = base.doc.child(i),
      next = doc.child(i)
    if (prev.eq(next)) continue
    const block = blocks[i]
    if (!block || block.from < cursor || !prev.sameMarkup(next)) return null
    const replacement = patchBlock(
      source.slice(block.from, block.to),
      prev.textContent,
      next.textContent,
    )
    if (replacement === null) return null
    out.push(source.slice(cursor, block.from), replacement)
    cursor = block.to
  }
  out.push(source.slice(cursor))
  return out.join('')
}

function definitions(source: MarkdownSource) {
  return source.detached.map((item) => source.source.slice(item.from, item.to))
}

/** Only keep a minimal edit when parsing it reconstructs the current document,
 * including links, marks, and task state. Fall back to Milkdown for structural edits. */
export function writeBody(
  base: MarkdownSource | null,
  doc: Doc,
  parse: SourceParser,
  serialize: () => string,
) {
  if (!base) return serialize()
  if (base.doc.eq(doc)) return base.source
  const patch = patchBlocks(base, doc)
  if (patch !== null) {
    try {
      if (parse(patch).doc.eq(doc)) return patch
    } catch {
      /* Use the regular serializer. */
    }
  }
  let value = serialize()
  if (base.detached.length) {
    // Structural edits can normalize links to inline form and orphan a definition.
    // Retain every original definition, including ones not referenced anywhere.
    const result = parse(value)
    const kept = result.source ? definitions(result.source) : []
    const missing = definitions(base).filter((line) => {
      const i = kept.indexOf(line)
      if (i < 0) return true
      kept.splice(i, 1)
      return false
    })
    if (missing.length) {
      const restored =
        (value.trimEnd() ? value.trimEnd() + '\n\n' : '') + missing.join('\n\n') + '\n'
      const checked = parse(restored)
      if (
        !checked.doc.eq(result.doc) ||
        !checked.source ||
        checked.source.detached.length !== missing.length + (result.source?.detached.length ?? 0)
      )
        throw Error('unsafe')
      value = restored
    }
  }
  return value
}
