/**
 * Small HTTP helpers shared by the host routes.
 *
 * Extracted so the render, gateway and share routes read bodies, write JSON and
 * resolve the browser-facing origin through one implementation instead of three
 * copies that can drift.
 *
 * @module http
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

/** Read a request body with a hard ceiling. */
export const readJsonBody = async (request: IncomingMessage, limit: number): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buffer.length
    if (size > limit) throw new Error('请求体超过上限')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text.trim() === '' ? {} : JSON.parse(text) as Record<string, unknown>
}

/** Write one JSON response. */
export const writeJson = (response: ServerResponse, status: number, value: unknown): void => {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

/** The browser-facing origin of this DSH instance. */
export const requestOrigin = (request: IncomingMessage): string => {
  const header = (name: string): string | undefined => {
    const value = request.headers[name]
    return Array.isArray(value) ? value[0] : value
  }
  const proto = header('x-forwarded-proto')?.split(',')[0]?.trim() || 'http'
  const host = header('x-forwarded-host')?.split(',')[0]?.trim() || header('host') || '127.0.0.1:3080'
  return proto + '://' + host
}

/** The Bearer token the gateway attached to one request, if any. */
export const bearerToken = (request: IncomingMessage): string | null => {
  const raw = request.headers.authorization
  const authorization = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? ''
  if (!authorization.startsWith('Bearer ')) return null
  const token = authorization.slice(7).trim()
  return token === '' ? null : token
}
