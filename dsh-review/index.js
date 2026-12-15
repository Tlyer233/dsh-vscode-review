import { resolve } from 'node:path'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { ensureReviewRoot, reviewRoot } from './workbench.js'
import { installGateway } from './gateway.js'
import { installJobsBridge } from './jobs.js'

export const name = 'dsh-review'
export const inject = []

/** Join key with the browser `settings.plugin.item` card. Do not import host packages — this plugin is loaded from a path outside dsh's node_modules. */
const REVIEW_NS = 'dsh-review'

/**
 * Minimal schemastery-shaped schema: callable resolver + toJSON for describe().
 * @param {unknown} value
 * @returns {{ fileSend: string, snippetSend: string, sidebarSide: string, sidebarFloat: boolean, jobsTerminal: boolean, scopeFilter: boolean, autoWorkspace: boolean, openFilesInVscode: boolean, annotationToDsh: boolean, annoHeapBridge: boolean }}
 */
function reviewConfigSchema(value) {
  const v = value && typeof value === 'object' ? value : {}
  return {
    fileSend: v.fileSend === 'prefixed' ? 'prefixed' : 'path',
    snippetSend: v.snippetSend === 'pointer' ? 'pointer' : 'fence',
    sidebarSide: v.sidebarSide === 'right' ? 'right' : 'left',
    sidebarFloat: v.sidebarFloat !== false,
    // Off by default: background-job terminals stay out of VS Code until asked.
    jobsTerminal: v.jobsTerminal === true,
    // Both on by default: 0.1.43 row filter and 0.1.45 auto-register shipped
    // as the fixed behaviour; the 0.1.46 toggles only let users opt out.
    scopeFilter: v.scopeFilter !== false,
    autoWorkspace: v.autoWorkspace !== false,
    // On by default: in the VS Code workbench the built-in document preview
    // duplicates the editor the user is already looking at.
    openFilesInVscode: v.openFilesInVscode !== false,
    // Route browser element annotations to dsh (on) or keep VS Code's native
    // Copilot flow (off). The extension reads this to decide interception.
    annotationToDsh: v.annotationToDsh !== false,
    annoHeapBridge: v.annoHeapBridge !== false,
  }
}
reviewConfigSchema.toJSON = function toJSON() {
  return {
    type: 'object',
    properties: {
      fileSend: { type: 'string', default: 'path' },
      snippetSend: { type: 'string', default: 'fence' },
      sidebarSide: { type: 'string', default: 'left' },
      sidebarFloat: { type: 'boolean', default: true },
      jobsTerminal: { type: 'boolean', default: false },
      scopeFilter: { type: 'boolean', default: true },
      autoWorkspace: { type: 'boolean', default: true },
      openFilesInVscode: { type: 'boolean', default: true },
      annotationToDsh: { type: 'boolean', default: true },
      annoHeapBridge: { type: 'boolean', default: true },
    },
  }
}

/**
 * @param {object} ctx
 * @param {object} entry
 * @param {{ setSource: (fn: () => object) => void, onChange: () => void }} hooks
 * @description Same wiring as dsh-settings installSettingsSection, without importing it.
 */
function installReviewSettings(ctx, entry, hooks) {
  ctx.inject(['settings'], (sctx) => {
    if (!sctx.settings || typeof sctx.settings.register !== 'function') return
    const scope = sctx.settings.register(REVIEW_NS, reviewConfigSchema, { base: entry })
    hooks.setSource(() => scope.get())
    sctx.effect(() => () => {
      hooks.setSource(() => entry)
      hooks.onChange()
    })
    hooks.onChange()
    scope.watch(() => { hooks.onChange() })
  })
}

export function apply(ctx, config) {
  const entry = config && typeof config === 'object' ? { ...config } : {}
  let source = () => entry
  // Card-saved settings live in <reviewRoot>/settings.json (migrated from the
  // legacy shadow/settings.json if present). They layer on top of the cordis
  // row so both sources are honored at boot.
  let override = {}
  try {
    const dir = ensureReviewRoot()
    const storedPath = resolve(dir, 'settings.json')
    const legacyPath = resolve(dir, 'shadow', 'settings.json')
    if (existsSync(storedPath)) {
      override = reviewConfigSchema(JSON.parse(readFileSync(storedPath, 'utf8')))
    } else if (existsSync(legacyPath)) {
      override = reviewConfigSchema(JSON.parse(readFileSync(legacyPath, 'utf8')))
      writeFileSync(storedPath + '.tmp', JSON.stringify(override, null, 2))
      renameSync(storedPath + '.tmp', storedPath)
    }
  } catch { /* keep row config only */ }
  if (Object.keys(override).length) Object.assign(entry, override)
  installReviewSettings(ctx, entry, {
    setSource: (current) => { source = current },
    onChange: () => {
      try { console.info('[dsh-review] settings', source()) } catch { /* noop */ }
    },
  })

  console.info('[dsh-review] review root =', reviewRoot())

  // Expose background jobs + settings to the VSCode extension (SSE + kill by id).
  // `jobs`/`webServer` are cordis services: only reachable inside an injected
  // sub-context (bare ctx.jobs throws "cannot get property ... without inject").
  // installJobsBridge is idempotent (symbol flags), so the inject callback
  // re-running on service changes is safe.
  try {
    ctx.inject(['jobs', 'webServer', 'connection'], (sctx) => {
      installGateway(sctx)
      installJobsBridge(sctx, {
        get: () => reviewConfigSchema({ ...source(), ...override }),
        set: (patch) => {
          const merged = reviewConfigSchema({ ...source(), ...override, ...(patch || {}) })
          override = merged
          Object.assign(entry, merged)
          const dir = ensureReviewRoot()
          mkdirSync(dir, { recursive: true })
          const target = resolve(dir, 'settings.json')
          writeFileSync(target + '.tmp', JSON.stringify(merged, null, 2))
          renameSync(target + '.tmp', target)
          return merged
        },
      })
    })
  } catch (e) {
    console.warn('[dsh-review] jobs bridge failed:', e && e.message || e)
  }
}
