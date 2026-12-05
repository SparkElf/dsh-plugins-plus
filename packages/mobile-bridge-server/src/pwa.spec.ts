import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createBridgeServer } from './server.ts'
import { UserStore } from './store.ts'
import { CLIENT_SOURCE, PWA_HEAD, SW_SOURCE } from './phone.ts'
import { Script } from 'node:vm'

const open: Array<{ close: () => void }> = []
afterEach(() => { for (const entry of open.splice(0)) entry.close() })

/** Start the real server on an ephemeral port. */
const startServer = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bridge-pwa-'))
  const store = new UserStore(join(dir, 'users.json'), 'test-secret-at-least-16-chars')
  const server = createBridgeServer(store, {})
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  open.push({ close: () => { server.close(); rmSync(dir, { recursive: true, force: true }) } })
  return 'http://127.0.0.1:' + String(port)
}

describe('phone PWA install surface', () => {
  it('serves a /bridge/-scoped manifest with install icons', async () => {
    const base = await startServer()
    const res = await fetch(base + '/bridge/manifest.webmanifest')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/manifest+json')
    const manifest = JSON.parse(await res.text()) as Record<string, unknown>
    expect(manifest.start_url).toBe('/bridge/')
    expect(manifest.scope).toBe('/bridge/')
    expect(manifest.display).toBe('standalone')
    expect((manifest.icons as Array<{ sizes: string }>).map(icon => icon.sizes)).toEqual(['192x192', '512x512', '512x512'])
  })

  it('serves the service worker under the /bridge/ scope and the install guide', async () => {
    const base = await startServer()
    const sw = await fetch(base + '/bridge/sw.js')
    expect(sw.status).toBe(200)
    expect(sw.headers.get('service-worker-allowed')).toBe('/bridge/')
    const guide = await fetch(base + '/bridge/pwa-install.js')
    expect(guide.status).toBe(200)
    expect(await guide.text()).toContain('beforeinstallprompt')
  })

  it('serves png icons for manifest and apple-touch-icon', async () => {
    const base = await startServer()
    for (const name of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
      const res = await fetch(base + '/bridge/' + name)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(100)
    }
  })

  it('injects manifest/theme/apple-touch/install-guide into relayed HTML heads', () => {
    expect(PWA_HEAD).toContain('rel="manifest" href="/bridge/manifest.webmanifest"')
    expect(PWA_HEAD).toContain('rel="apple-touch-icon"')
    expect(PWA_HEAD).toContain('/bridge/pwa-install.js')
    expect(CLIENT_SOURCE).toContain("register('/sw.js', { scope: '/'")
    // SW scope '/' is an ancestor of the manifest start_url '/bridge/', so install
    // criteria hold while '/' navigations stay relay-forwarded (not Sub2API).
    expect(CLIENT_SOURCE).toContain("location.assign('/')")
  })

  it('SW source interpolates PWA_HEAD (no bare module identifier) and parses', () => {
    // The head-inject lives inside the SW template; a bare PWA_HEAD there is a
    // ReferenceError at SW runtime that kills every relayed HTML navigation.
    expect(SW_SOURCE).not.toMatch(/\bPWA_HEAD\b/)
    expect(SW_SOURCE).toContain('rel="manifest" href="/bridge/manifest.webmanifest"')
    expect(() => new Script(SW_SOURCE)).not.toThrow()
  })
})
