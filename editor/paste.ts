import type { EditorView } from '@milkdown/kit/prose/view'
import type { Selection, SelectionBookmark } from '@milkdown/kit/prose/state'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { ask, failure, t, toast } from './ui.js'

// Normalize pasted pixels, never HTML, URLs, a file name or metadata from the clipboard.
async function png(file: File): Promise<string> {
  if (file.size > 16 * 1024 * 1024) throw Error('largeImage')
  const image = await createImageBitmap(file)
  try {
    if (image.width * image.height > 32 * 1024 * 1024) throw Error('largeImage')
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('canvas')
    let scale = Math.min(1, 2400 / Math.max(image.width, image.height))
    for (let attempt = 0; attempt < 8; attempt++) {
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('largeImage')
      if (blob.size <= 524288) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () =>
            typeof reader.result === 'string'
              ? resolve(reader.result.split(',')[1])
              : reject(Error('image'))
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
      }
      scale *= Math.min(0.85, Math.sqrt(524288 / blob.size) * 0.96)
    }
    throw Error('largeImage')
  } finally {
    image.close()
  }
}

export function imagePaste(getVersion?: () => string) {
  const key = new PluginKey<SelectionBookmark | null>('light-paste')
  async function insert(view: EditorView, selection: Selection, file: File, version: string) {
    view.dispatch(view.state.tr.setMeta(key, selection.getBookmark()))
    try {
      const base64 = await png(file)
      if (view.isDestroyed || !view.editable || getVersion?.() !== version) return
      const { src } = await ask('pasteImage', { base64, version })
      if (view.isDestroyed || !view.editable || getVersion?.() !== version) {
        toast(t('图片已存至 ', 'Saved image to ') + src)
        return
      }
      const { state } = view
      const at = key.getState(state)?.resolve(state.doc)
      if (!at) return
      const node = state.schema.nodes.image.create({ src, alt: t('图片', 'Image') })
      const tr = state.tr.replaceRangeWith(at.from, at.to, node)
      view.dispatch(tr.setMeta(key, null))
    } catch (e) {
      toast(
        e instanceof Error && e.message === 'largeImage'
          ? t('图片太大，请缩小后再粘贴。', 'Reduce the image dimensions and try again.')
          : failure(e),
      )
    } finally {
      if (!view.isDestroyed && key.getState(view.state))
        view.dispatch(view.state.tr.setMeta(key, null))
    }
  }
  return new Plugin<SelectionBookmark | null>({
    key,
    state: {
      init: () => null,
      apply(tr, prev) {
        const next = tr.getMeta(key)
        return next === undefined ? (prev?.map(tr.mapping) ?? null) : next
      },
    },
    props: {
      handleDOMEvents: {
        paste(view, event) {
          const files = Array.from(event.clipboardData?.files || [])
          if (!files.length || !view.editable || !getVersion) return false
          event.preventDefault()
          if (!event.isTrusted) return true
          const file = files[0]
          if (files.length !== 1 || !/^image\/(png|jpeg|gif|webp)$/i.test(file.type)) {
            toast(
              t(
                '请每次粘贴一张 PNG、JPEG、GIF 或 WebP 图片。',
                'Paste one PNG, JPEG, GIF or WebP at a time.',
              ),
            )
          } else if (key.getState(view.state)) {
            toast(t('上一张图片还在处理。', 'An image is still being processed.'))
          } else if (
            !view.state.selection.$from.parent.canReplaceWith(
              view.state.selection.$from.index(),
              view.state.selection.$from.index(),
              view.state.schema.nodes.image,
            )
          ) {
            toast(t('请在正文段落中粘贴图片。', 'Paste the image in a paragraph.'))
          } else void insert(view, view.state.selection, file, getVersion())
          return true
        },
      },
    },
  })
}
