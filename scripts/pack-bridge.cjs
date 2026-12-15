'use strict'
// Keep the offline bridge and compatibility metadata in the same VSIX.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const root = path.join(__dirname, '..')
const source = path.join(root, 'dsh-review')
const dst = path.join(root, 'dsh-review-vscode', 'bridge')
const manifest = require('../dsh-review/package.json')
if (manifest.version !== require('../dsh-review-vscode/package.json').version) throw Error('Version mismatch')
fs.mkdirSync(dst, { recursive: true })
const args = ['pack', '--ignore-scripts', '--json', '--pack-destination', dst]
const cmd = process.env.npm_execpath
const result = execFileSync(cmd ? process.execPath : 'npm', cmd ? [cmd, ...args] : args, {
  cwd: source,
  encoding: 'utf8',
  shell: !cmd && process.platform === 'win32',
})
const [{ filename, files }] = JSON.parse(result)
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
for (const file of manifest.files) {
  if (!files.some((item) => item.path === file)) throw Error('Missing bridge file ' + file)
}
const capsule = path.join(dst, 'dsh-review.tgz')
fs.renameSync(path.join(dst, filename), capsule)
const index = {
  dsh: manifest.engines.dsh.split(' || ')[0],
  supported: manifest.engines.dsh.split(' || '),
  version: manifest.version,
  digest: sha(capsule),
  files: Object.fromEntries(manifest.files.map((f) => [f, sha(path.join(source, f))])),
}
fs.writeFileSync(path.join(dst, 'manifest.json'), JSON.stringify(index, null, 2) + '\n')
console.log(filename, index.digest)
