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
// UI-only releases reuse the installed bridge. Its version must match the
// status route checked during the handshake, independently of the VSIX.
const jobs = fs.readFileSync(path.join(source, 'jobs.js'), 'utf8')
if (!jobs.includes("bridge: '" + manifest.version + "'")) throw Error('Bridge status version mismatch')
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
