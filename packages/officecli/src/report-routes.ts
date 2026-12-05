/**
 * Host wiring for the HTML data-report preference: one settings route pair and
 * one prompt section, both owned by this plugin.
 *
 * The route is the only writer of the preference file; after a successful write
 * the prompt section is re-registered so the next assembled session prompt carries
 * the new behavior. The section is registered even without a web server (a
 * headless Host still assembles prompts); the routes need one.
 *
 * @module @sparkelf/dsh-officecli/report-routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { OFFICECLI_API, OFFICECLI_API_PREFIX, type ReportSettingsView } from './api.js'
import {
  readReportSettingsSync,
  reportSettingsPath,
  writeReportSettingsSync,
} from './report-settings.js'
import {
  REPORT_PROMPT_SECTION_NAME,
  REPORT_PROMPT_SECTION_ORDER,
  reportPromptText,
} from './report-prompt.js'

/** The optional Host neighbours this wiring consumes, declared structurally. */
export interface ReportHostContext {
  /** Same-origin route registry; absent on a headless Host. */
  readonly webServer?: {
    register: (route: {
      kind: 'prefix'
      path: string
      handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>
    }) => () => void
  }
  /** Prompt assembly registry; absent on an older Host. */
  readonly systemPrompt?: {
    section: (section: { name: string; order: number; text: string }) => () => void
  }
  /** Effect lifecycle; a bare test context has none. */
  readonly effect?: (run: () => () => void, label?: string) => void
  /** Diagnostic sink. */
  readonly logger?: { warn: (...args: unknown[]) => void }
}

/** Largest request body the settings write accepts; the payload is one boolean. */
const MAX_BODY_BYTES = 64 * 1024

/** Write one JSON answer with the no-store policy a preference read needs. */
function writeJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(body))
}

/**
 * Read a bounded JSON body.
 * @param request - the incoming write request.
 * @returns the decoded object, or undefined when the body is absent or not a JSON object.
 * @throws when the body exceeds {@link MAX_BODY_BYTES}.
 */
function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.once('end', () => {
      if (chunks.length === 0) { resolve(undefined); return }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
        resolve(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : undefined)
      } catch {
        resolve(undefined)
      }
    })
    request.once('error', reject)
  })
}

/**
 * Mount the preference routes and the prompt section on a Host context.
 *
 * Every registration is an effect; a context without the effect lifecycle (a
 * bare unit-test double) mounts nothing. Missing optional neighbours are skipped
 * individually so the tool/skill half keeps working on a partial Host.
 * @param ctx - the plugin context, read structurally.
 * @param path - preference file override, injectable for tests.
 */
export function installDataReportPreference(ctx: ReportHostContext, path = reportSettingsPath()): void {
  if (typeof ctx.effect !== 'function') return
  let current: ReportSettingsView = readReportSettingsSync(path)

  let disposePrompt: (() => void) | undefined
  const syncPrompt = (): void => {
    if (ctx.systemPrompt === undefined) return
    disposePrompt?.()
    disposePrompt = ctx.systemPrompt.section({
      name: REPORT_PROMPT_SECTION_NAME,
      order: REPORT_PROMPT_SECTION_ORDER,
      text: reportPromptText(current.htmlDashboardReport),
    })
  }

  if (ctx.systemPrompt !== undefined) {
    syncPrompt()
    ctx.effect(() => () => {
      disposePrompt?.()
      disposePrompt = undefined
    }, 'officecli: data-report prompt section')
  }

  if (ctx.webServer === undefined) return
  const webServer = ctx.webServer
  ctx.effect(() => webServer.register({
    kind: 'prefix',
    path: OFFICECLI_API_PREFIX,
    handler: async (request, response) => {
      const method = new URL(request.url ?? '/', 'http://dsh.internal').pathname
        .slice(`${OFFICECLI_API_PREFIX}/`.length)
      try {
        if (method === OFFICECLI_API.reportSettingsGet) {
          if (request.method !== 'GET') { writeJson(response, 405, { error: 'use GET' }); return }
          writeJson(response, 200, current)
          return
        }
        if (method === OFFICECLI_API.reportSettingsSet) {
          if (request.method !== 'POST') { writeJson(response, 405, { error: 'use POST' }); return }
          const body = await readJsonBody(request)
          if (typeof body?.htmlDashboardReport !== 'boolean') {
            writeJson(response, 400, { error: 'htmlDashboardReport must be a boolean' })
            return
          }
          current = writeReportSettingsSync({ htmlDashboardReport: body.htmlDashboardReport }, path)
          syncPrompt()
          writeJson(response, 200, current)
          return
        }
        writeJson(response, 404, { error: `unknown officecli method: ${method}` })
      } catch (error) {
        ctx.logger?.warn?.('officecli: report settings route failed')
        ctx.logger?.warn?.(error)
        writeJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  }), 'officecli: report settings routes')
}
