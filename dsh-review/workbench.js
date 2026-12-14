/**
 * Shared storage root for dsh-review (+ mirrored by dsh-review-vscode).
 *
 *   $DSH_HOME/review/settings.json — persisted settings card values
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function dshHome() {
  const env = process.env.DSH_HOME && String(process.env.DSH_HOME).trim()
  return env || join(homedir(), '.dsh')
}

/** ~/.dsh/review */
export function reviewRoot() {
  return join(dshHome(), 'review')
}

export function ensureReviewRoot() {
  const root = reviewRoot()
  mkdirSync(root, { recursive: true })
  return root
}
