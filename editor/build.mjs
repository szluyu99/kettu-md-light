import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const folder = fileURLToPath(new URL('.', import.meta.url))
process.chdir(folder)
const ui = '../sh.kettu/ui'
const result = await build({
  absWorkingDir: folder,
  entryPoints: ['./index.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome128',
  outfile: ui + '/reader.js',
  metafile: true,
  charset: 'utf8',
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: '// Generated from editor/index.ts. Bundled licenses in THIRD-PARTY-NOTICES.txt.' },
})
const used = new Set()
for (const o of Object.values(result.metafile.outputs)) {
  for (const [name, details] of Object.entries(o.inputs)) {
    if (details.bytesInOutput && name.includes('node_modules/')) {
      let dir = path.dirname(name)
      while (dir !== path.dirname(dir)) {
        if (
          fs.existsSync(dir + '/package.json') &&
          JSON.parse(fs.readFileSync(dir + '/package.json')).name
        )
          break
        dir = path.dirname(dir)
      }
      used.add(dir)
    }
  }
}
const notices = []
for (const dir of [...used].sort()) {
  const pkg = JSON.parse(fs.readFileSync(dir + '/package.json', 'utf8'))
  const names = fs.readdirSync(dir).filter((f) => /^(licen[sc]e|notice|copying)([. -]|$)/i.test(f))
  if (!names.length) console.warn('Check license for', pkg.name, pkg.license)
  notices.push(
    [
      pkg.name + ' ' + pkg.version + ' (' + pkg.license + ')',
      ...names.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')),
    ].join('\n'),
  )
}
fs.writeFileSync('../THIRD-PARTY-NOTICES.txt', notices.join('\n\n'))
const bytes = fs.readdirSync(ui).reduce((sum, f) => sum + fs.statSync(path.join(ui, f)).size, 0)
console.log(used.size + ' packages, ' + bytes + ' UI bytes')
if (bytes > 5 * 1024 * 1024) throw Error('Custom view exceeds 5 MiB')
