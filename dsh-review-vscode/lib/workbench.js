'use strict'

/**
 * Shared storage root — mirrors dsh-review/workbench.js.
 *
 *   $DSH_HOME/review/settings.json — persisted settings card values
 */

const os = require('node:os')
const path = require('node:path')

function dshHome() {
  const env = process.env.DSH_HOME && String(process.env.DSH_HOME).trim()
  return env || path.join(os.homedir(), '.dsh')
}

/** ~/.dsh/review */
function reviewRoot() {
  return path.join(dshHome(), 'review')
}

module.exports = {
  dshHome,
  reviewRoot,
}
