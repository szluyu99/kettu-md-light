import { at, make, open, browser, draft, session } from './harness.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

after(() => browser.close())
async function until(check) {
  for (let i = 0; i < 120; i++) {
    if (await check()) return
    await sleep(40)
  }
  assert.fail('Timed out waiting for editor state')
}

const cases = {
  unused_reference: '看[甲][id]句子\n\n[id]: https://example.org/ "说明"\n\n[unused]: /unused.md\n',
  shared_reference: '看[甲][id]句子\n\n还有[乙][id]\n\n[id]: https://example.org/ "说明"\n',
  section: '[甲][id]句子\n\n[id]: ./a.md\n\n---\n\n[乙][id]\n',
  middle_comment: '[甲][id]句子\n\n[id]: ./a.md\n\n<!-- article -->\n\n[乙][id]\n',
  frontmatter: '---\ntitle: 原始\n---\n\n句子\n',

  normal: '# 标题\n\n句子\n\n另一段。\n',
  bom_crlf: '\ufeff---\r\ntitle: 示例\r\n---\r\n\r\n句子\r\n\r\n结尾\r\n',
  links: '句子\n\n[链接][id]\n\n[id]: https://example.org/ "说明"\n',
  reference: '看[链接][id]句子\n\n[id]: https://example.org/ "说明"\n',
  footnote: '句子\n\n脚注[^1]\n\n[^1]: 注释内容\n',
  foot_here: '脚注[^1]句子\n\n[^1]: 注释内容\n',
  math: '句子\n\n$$\na^2+b^2=c^2\n$$\n',
  raw: '句子\n\n<!-- 文章备注 -->\n\n<details>\n<summary>标题</summary>\n隐藏内容\n</details>\n',
  image: '句子\n\n![本地](./fig.png)\n\n![外部](https://example.org/1.png)\n',
  table: '句子\n\n|列甲|列乙|\n|---|---|\n|甲|乙|\n',
  tasks: '句子\n\n- [ ] 走路\n  - [x] 检查\n',
  diagram: '句子\n\n~~~mermaid\ngraph TD\n a-->b\n~~~\n',
  smart: '句子\n\n[示例](<支持 空格.md> "标题")\n\n> [!WARNING]\n> 有风险\n',
  noNL: '句子',
  lines: '句子\n\n\n\n后一段\n\n\n',
  wiki: '句子\n\n[[其他文章]] #tag\n',
  link_defs: '句子\n\n[未用]: /unused.md\n\n正文\n',
  inline: '前言 <span style="color:red">红字</span> 句子\n',
  endfoot: '句子\n\n---\n\n脚注[^end]\n\n[^end]: 说明\n',
}

for (const [name, source] of Object.entries(cases)) {
  test('one plain-text edit preserves the rest of the source: ' + name, async (t) => {
    const h = make(source)
    const w = await open(h, { test: t })
    await w.append('改')
    assert.ok((await w.line.textContent()).endsWith('句子改'))
    await w.save()
    assert.equal(h.files.text(at), source.replace('句子', '句子改'))
    assert.equal(draft(h), undefined)
  })
}

test('both windows can recover their own text after conflicting edits', async (t) => {
  const h = make('文稿。\n')
  const a = await open(h, { test: t })
  const b = await open(h, { test: t })
  await a.append('甲')
  await until(() => draft(h) === '文稿。甲\n')
  await b.append('乙')
  await b.page.locator('#copies').waitFor()
  await b.append('补')
  await b.page.getByRole('button', { name: '读取最新文件' }).click()
  await b.page.getByRole('button', { name: '查看草稿' }).waitFor()
  await b.page.locator('#copies').click()
  await b.page.locator('#draftText').waitFor()
  assert.equal(await b.page.locator('#draftText').inputValue(), '文稿。乙补\n')
  await b.page.locator('#back').click()
  await b.page.getByRole('button', { name: '查看草稿' }).click()
  assert.equal(await b.page.locator('#draftText').inputValue(), '文稿。甲\n')
  assert.equal(h.files.text(at), '文稿。\n')
})

test('a disk conflict protects edits made immediately before reload', async (t) => {
  const h = make('首段\n')
  const w = await open(h, { test: t })
  await w.append('甲')
  await h.files.change(at, '外部新版\n')
  await w.save()
  await w.append('乙')
  await w.page.getByRole('button', { name: '读取最新文件' }).click()
  await w.page.getByRole('button', { name: '查看草稿' }).click()
  await w.page.locator('#draftText').waitFor()
  assert.equal(await w.page.locator('#draftText').inputValue(), '首段甲乙\n')
  assert.equal(h.files.text(at), '外部新版\n')
})

test('undo and save while the draft acknowledgement is outstanding', async (t) => {
  const h = make('原文\n')
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const w = await open(h, { test: t, hold: { draft: gate.promise } })
  await w.append('撤销')
  await until(() => draft(h) === '原文撤销\n')
  await w.page.keyboard.press('ControlOrMeta+z')
  assert.equal(await w.article.innerText(), '原文')
  await w.save()
  gate.resolve()
  await until(() => draft(h) === undefined)
  const next = await open(h, { test: t })
  assert.equal((await next.state()).editable, 'true')
  assert.equal(h.files.text(at), '原文\n')
})

test('marking text preserves unused reference definitions', async (t) => {
  const source = '文章正文\n\n[unused]: /unused.md\n'
  const h = make(source),
    w = await open(h, { test: t })
  await w.line.click({ clickCount: 3 })
  await w.page.locator('[data-mark="strong"]').click()
  await w.save()
  assert.match(h.files.text(at), /\*\*文章正文\*\*/)
  assert.match(h.files.text(at), /\[unused\]: \/unused.md/)
})

test('local comments survive reopen and never edit the article', async (t) => {
  const source = '原文在这里。\n'
  const h = make(source),
    w = await open(h, { test: t })
  await w.line.click({ clickCount: 3 })
  await w.page.locator('#annotate').click()
  await w.page.locator('#body').fill('调整开头')
  await w.page.locator('#add').click()
  await w.page.locator('.pin').waitFor()
  const next = await open(h, { test: t })
  await next.page.locator('.pin').click()
  assert.match(await next.page.locator('#messages').innerText(), /调整开头/)
  await next.page.locator('#comments').click()
  await next.page.locator('#entries .note').waitFor()
  assert.equal(
    await next.page.locator('#handoff, #selectText, #exportText, #instructions').count(),
    0,
  )
  assert.deepEqual(await next.page.locator('.threadFoot button').allTextContents(), [
    '删除',
    '解决',
  ])
  await until(() => next.events.some(({ op }) => op === 'stage'))
  const result = await h.hook('slot.run', {
    slot: 'composer.action',
    id: 'insert-notes-button',
    session,
    text: '请检查',
    locale: 'zh-CN',
  })
  assert.match(result.insert, /notes\/doc\.md[\s\S]*调整开头/)
  assert.equal(h.files.text(at), source)
})

test('the drawer distinguishes resolving, canceling and permanently deleting a discussion', async (t) => {
  const source = '周末骑行。\n'
  const h = make(source)
  const { page, line, events } = await open(h, { test: t, viewport: { width: 390, height: 660 } })
  await line.click({ clickCount: 3 })
  await page.locator('#annotate').click()
  await page.locator('#body').fill('具体是哪一天？')
  await page.locator('#add').click()
  await page.locator('.pin').waitFor()
  await page.locator('#body').fill('周日')
  await page.locator('#add').click()
  await page.locator('.message').nth(1).waitFor()
  await page.locator('#comments').click()
  const actions = page.locator('.threadFoot')
  const dialog = page.locator('#deleteNote')
  await actions.getByText('删除').click()
  assert.equal(await dialog.locator('#deletePreview').innerText(), '具体是哪一天？')
  assert.match(await dialog.innerText(), /所有回复/)
  assert.equal(
    await page.locator('#cancelDelete').evaluate((el) => el === document.activeElement),
    true,
  )
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await page.locator('#drawer').isVisible())
  await actions.getByText('删除').click()
  await dialog.getByText('取消').click()
  assert.equal(
    events.some(({ op }) => op === 'remove'),
    false,
  )
  await actions.getByText('解决').click()
  await page.locator('.noNotes').waitFor()
  assert.equal(await page.locator('#doneTab').innerText(), '已解决 1')
  assert.equal(await page.locator('.pin').count(), 0)
  await page.locator('#doneTab').click()
  assert.match(await actions.innerText(), /1 条回复/)
  await actions.getByText('重新打开').click()
  await page.locator('.pin').waitFor()
  await page.locator('#openTab').click()
  await actions.getByText('解决').click()
  await page.locator('.noNotes').waitFor()
  await page.locator('#doneTab').click()
  await actions.getByText('删除').click()
  await dialog.getByText('确认删除').click()
  await page.locator('.noNotes').waitFor()
  assert.equal(await page.locator('#doneTab').innerText(), '已解决 0')
  assert.equal(events.filter(({ op }) => op === 'remove').length, 1)
  const next = await open(h, { test: t })
  await next.page.locator('#comments').click()
  assert.deepEqual(await next.page.locator('.filters button').allTextContents(), [
    '未解决 0',
    '已解决 0',
  ])
  assert.equal(h.files.text(at), source)
})

test('deleting one reply keeps the thread and a draft reply, deleting the thread clears its pin', async (t) => {
  const source = 'A new paragraph.\n'
  const h = make(source)
  const { page, line } = await open(h, { test: t, lang: 'en', dark: true })
  await line.click({ clickCount: 3 })
  await page.locator('#annotate').click()
  await page.locator('#body').fill('Check opening')
  await page.locator('#add').click()
  await page.locator('.pin').waitFor()
  await page.locator('#body').fill('Drop this reply')
  await page.locator('#add').click()
  const messages = page.locator('.message')
  await messages.nth(1).waitFor()
  await page.locator('#body').fill('Keep this draft')
  await page.getByRole('button', { name: 'Delete reply' }).click()
  assert.match(await page.locator('#deleteNote').innerText(), /Only this reply/)
  await page.locator('#confirmDelete').click()
  await messages.nth(1).waitFor({ state: 'detached' })
  assert.equal(await messages.locator('p').innerText(), 'Check opening')
  assert.equal(await page.locator('#body').inputValue(), 'Keep this draft')
  await page.getByRole('button', { name: 'Delete thread' }).click()
  await page.locator('#cancelDelete').click()
  assert.ok(await page.locator('#commentPop').isVisible())
  await page.getByRole('button', { name: 'Delete thread' }).click()
  await page.locator('#confirmDelete').click()
  await page.locator('.pin').waitFor({ state: 'detached' })
  assert.equal(await page.locator('#commentPop').isVisible(), false)
  await line.click({ clickCount: 3 })
  await page.locator('#annotate').click()
  assert.equal(await page.locator('#body').inputValue(), '')
  await page.locator('#body').fill('New feedback')
  await page.locator('#add').click()
  await page.locator('.pin').waitFor()
  assert.deepEqual(await messages.locator('p').allTextContents(), ['New feedback'])
  assert.equal(h.files.text(at), source)
})

test('store a task toggle, follow a local link, and keep unsupported Ask hidden', async (t) => {
  const h = make('说明\n\n- [ ] 核对标题\n\n[参考](other.md)\n')
  await h.files.change({ ...at, path: 'notes/other.md' }, '# 参考资料\n')
  const w = await open(h, { test: t })
  await w.line.click({ clickCount: 3 })
  await w.page.locator('#popup').waitFor()
  assert.equal(await w.page.locator('#quoteSelection').isVisible(), false)
  await w.page.keyboard.press('Escape')
  await w.page.locator('#popup').waitFor({ state: 'hidden' })
  await w.article.locator('input[type=checkbox]').click()
  await w.save()
  assert.match(h.files.text(at), /\[x\] 核对标题/i)
  await w.article.locator('a').click()
  await w.page.locator('#linked .ProseMirror').waitFor()
  assert.equal(
    await w.page.locator('#linked .ProseMirror').getAttribute('contenteditable'),
    'false',
  )
})

test('a second window saving immediately also keeps a recovery copy when the page goes away', async (t) => {
  const h = make('同一篇\n')
  const a = await open(h, { test: t })
  const b = await open(h, { test: t })
  await a.append('第一版')
  await until(() => draft(h) === '同一篇第一版\n')
  await b.append('第二版')
  await b.save()
  await b.page.locator('#copies').waitFor()
  await b.page.close()
  await a.save()
  const c = await open(h, { test: t })
  await c.page.locator('#copies').click()
  await c.page.locator('#draftText').waitFor()
  assert.equal(await c.page.locator('#draftText').inputValue(), '同一篇第二版\n')
  await c.page.locator('#forget').click()
  assert.ok(await c.page.locator('#recovery').isVisible())
  await c.page.locator('#forget').click()
  await c.page.locator('#copies').waitFor({ state: 'hidden' })
  assert.equal(h.files.text(at), '同一篇第一版\n')
})

test('the read-only fallback loads without exposing editing or write controls', async (t) => {
  const h = make('文'.repeat(270000))
  const w = await open(h, { test: t, lang: 'en' })
  assert.equal((await w.state()).editable, 'false')
  assert.equal(await w.page.locator('#save').isVisible(), false)
  assert.equal(await w.page.locator('#comments').isVisible(), false)
  assert.match((await w.state()).notice, /truncated/)
  assert.equal(h.files.text(at).length, 270000)
})

test('the latest disk version reloads only when the reader is idle', async (t) => {
  const h = make('初稿\n')
  const w = await open(h, { test: t })
  await h.files.change(at, '外部修改\n')
  await w.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await w.article.getByText('外部修改', { exact: true }).waitFor()
  await w.append('，接着写')
  await h.files.change(at, '再一次外部修改\n')
  await w.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await until(() => draft(h) === '外部修改，接着写\n')
  assert.equal(await w.article.innerText(), '外部修改，接着写')
  assert.equal(h.files.text(at), '再一次外部修改\n')
})

test('slash menu changes a paragraph into a heading in a narrow dark window', async (t) => {
  const h = make('新章节\n')
  const w = await open(h, {
    test: t,
    lang: 'en',
    dark: true,
    viewport: { width: 380, height: 620 },
  })
  await w.append(' /h2')
  await w.page.locator('#slashMenu').waitFor()
  await w.page.keyboard.press('Enter')
  await w.article.locator('h2').waitFor()
  await w.save()
  assert.match(h.files.text(at), /^## 新章节/)
  assert.equal(
    await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
  )
})
