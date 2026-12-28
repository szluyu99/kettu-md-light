// Package exactly the reviewed runtime and listing, never the developer's working directory.
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  lstatSync,
  realpathSync,
  rmSync,
  utimesSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
const plugin = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'))
if (plugin.name !== 'kettu-md-light' || !/^\d+\.\d+\.\d+$/.test(plugin.version))
  throw Error('Unexpected manifest')
const dist = join(root, 'dist'),
  stage = join(dist, 'light-read')
const zip = join(dist, plugin.name + '-' + plugin.version + '.zip')
const entries = [
  'plugin.json',
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
  'THIRD-PARTY-NOTICES.txt',
  'assets/icon.png',
  '.kettu/listing.json',
  '.kettu/screenshots/reading.png',
  '.kettu/screenshots/comments.png',
  'sh.kettu/main.js',
  'sh.kettu/ui/index.html',
  'sh.kettu/ui/reader.js',
  'sh.kettu/ui/reader.css',
].sort()
mkdirSync(dist, { recursive: true })
if (realpathSync(dist) !== dist) throw Error('Expected a local dist folder')
rmSync(stage, { force: true, recursive: true })
rmSync(zip, { force: true })
let bytes = 0
for (const name of entries) {
  const file = join(root, name)
  const info = lstatSync(file)
  if (!info.isFile() || realpathSync(file) !== file)
    throw Error('Only regular package files are allowed: ' + name)
  bytes += info.size
  const dest = resolve(stage, name)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(file, dest)
  utimesSync(dest, 946684800, 946684800)
}
if (bytes > 10_000_000 || entries.length > 400) throw Error('Marketplace package exceeds limits')
execFileSync('zip', ['-X', '-q', zip, ...entries], {
  cwd: stage,
  env: { ...process.env, TZ: 'UTC', COPYFILE_DISABLE: '1' },
})
execFileSync('unzip', ['-tq', zip])
console.log(
  entries.length +
    ' files, ' +
    bytes +
    ' bytes. Created dist/' +
    plugin.name +
    '-' +
    plugin.version +
    '.zip',
)
