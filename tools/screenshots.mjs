import { readFileSync, mkdirSync } from 'node:fs'
import { make, open, browser } from '../browser/harness.mjs'
const screens = '.kettu/screenshots'
mkdirSync(screens, { recursive: true })
try {
  const icon = await browser.newPage({ viewport: { width: 512, height: 512 } })
  await icon.setContent(
    '<style>body{margin:0}svg{display:block}</style>' + readFileSync('assets/icon.svg', 'utf8'),
  )
  await icon.screenshot({ path: 'assets/icon.png', omitBackground: true })
  await icon.close()
  for (const dark of [false, true]) {
    const h = make(readFileSync('examples/sample.md', 'utf8'))
    const w = await open(h, { dark, viewport: { width: 844, height: 680 } })
    const { page } = w
    const para = w.article.locator(':scope > p').nth(2)
    await para.evaluate((el) => {
      const s = window.getSelection()
      el.closest('.ProseMirror').focus()
      s.setBaseAndExtent(el.firstChild, 0, el.firstChild, el.firstChild.length - 1)
    })
    await page.locator('#annotate').waitFor()
    if (dark) {
      await page.locator('#annotate').click()
      await page.locator('#body').fill('这里可以补一句桥下的声音，让画面更具体。')
      await page.locator('#add').click()
      await page.locator('.pin').waitFor()
      await page
        .locator('#messages')
        .getByText(/桥下的声音/)
        .waitFor()
      await page.mouse.move(2, 2)
    }
    await page.screenshot({ path: screens + (dark ? '/comments.png' : '/reading.png') })
    if (w.errors.length) throw w.errors[0]
    await page.close()
  }
} finally {
  await browser.close()
}
