import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createBridgeServer } from './server.ts'
import { UserStore } from './store.ts'
import { CLIENT_SOURCE, PWA_HEAD, PWA_INSTALL_SOURCE, SW_SOURCE } from './phone.ts'
import { Script, createContext } from 'node:vm'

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

/** Minimal DOM element stub: only what the install guide touches. */
type StubElement = {
  tagName: string
  id: string
  textContent: string
  style: { cssText: string }
  children: StubElement[]
  parent: StubElement | null
  onclick: (() => void) | null
  appendChild(child: StubElement): StubElement
  remove(): void
}

function makeElement(tagName: string): StubElement {
  const el: StubElement = {
    tagName,
    id: '',
    textContent: '',
    style: { cssText: '' },
    children: [],
    parent: null,
    onclick: null,
    appendChild(child) { child.parent = el; el.children.push(child); return child },
    remove() {
      if (el.parent) el.parent.children = el.parent.children.filter(child => child !== el)
      el.parent = null
    },
  }
  return el
}

const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipadMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
}

/** Run the real install guide in a vm with a stub DOM; returns observation handles. */
function runInstallGuide(opts: { ua: string; standalone?: boolean; iosStandalone?: boolean; installed?: boolean; touchPoints?: number; bodyReady?: boolean }) {
  const windowListeners = new Map<string, Array<(event: unknown) => void>>()
  const docListeners = new Map<string, Array<() => void>>()
  const storage = new Map<string, string>()
  if (opts.installed) storage.set('dsh-bridge-pwa-installed', '1')
  const body = makeElement('body')
  const doc = {
    body: opts.bodyReady === false ? null : body,
    createElement: makeElement,
    addEventListener: (name: string, fn: () => void) => {
      const list = docListeners.get(name) ?? []
      list.push(fn)
      docListeners.set(name, list)
    },
  }
  const sandbox = {
    window: {
      matchMedia: (query: string) => ({ matches: query === '(display-mode: standalone)' && opts.standalone === true }),
      addEventListener: (name: string, fn: (event: unknown) => void) => {
        const list = windowListeners.get(name) ?? []
        list.push(fn)
        windowListeners.set(name, list)
      },
    },
    navigator: { userAgent: opts.ua, standalone: opts.iosStandalone === true ? true : undefined, maxTouchPoints: opts.touchPoints ?? 0 },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
    },
    document: doc,
  }
  createContext(sandbox)
  new Script(PWA_INSTALL_SOURCE).runInContext(sandbox)
  const textOf = (el: StubElement): string => el.textContent + el.children.map(textOf).join('')
  return {
    body,
    storage,
    fire: (name: string, event: unknown) => { for (const fn of windowListeners.get(name) ?? []) fn(event) },
    domReady: () => { doc.body = body; for (const fn of docListeners.get('DOMContentLoaded') ?? []) fn() },
    findBtn: () => body.children.find(child => child.id === 'dsh-pwa-install-btn'),
    findGuide: () => body.children.find(child => child.id === 'dsh-pwa-guide'),
    guideText: () => { const guide = body.children.find(child => child.id === 'dsh-pwa-guide'); return guide ? textOf(guide) : '' },
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('PWA install entry behavior (vm)', () => {
  it('shows the floating button on load without any beforeinstallprompt', () => {
    const guide = runInstallGuide({ ua: UA.androidChrome })
    const btn = guide.findBtn()
    expect(btn).toBeDefined()
    expect(btn?.textContent).toBe('安装到主屏幕')
    expect(btn?.style.cssText).toContain('position:fixed')
    expect(guide.findGuide()).toBeUndefined()
  })

  it('defers the button to DOMContentLoaded when injected into <head> before body exists', () => {
    const guide = runInstallGuide({ ua: UA.androidChrome, bodyReady: false })
    expect(guide.findBtn()).toBeUndefined()
    guide.domReady()
    expect(guide.findBtn()).toBeDefined()
  })

  it('click without a deferred prompt opens the iOS Safari share-sheet steps', () => {
    const guide = runInstallGuide({ ua: UA.iphoneSafari })
    guide.findBtn()?.onclick?.()
    const text = guide.guideText()
    expect(text).toContain('添加到主屏幕')
    expect(text).toContain('分享')
    expect(text).not.toContain('请先在 Safari 中打开本页')
    expect(guide.findGuide()?.style.cssText).toContain('position:fixed')
  })

  it('treats iPadOS masquerading as Macintosh as iOS', () => {
    const guide = runInstallGuide({ ua: UA.ipadMac, touchPoints: 5 })
    guide.findBtn()?.onclick?.()
    expect(guide.guideText()).toContain('分享')
  })

  it('tells iOS non-Safari browsers to open Safari first', () => {
    const guide = runInstallGuide({ ua: UA.iphoneChrome })
    guide.findBtn()?.onclick?.()
    expect(guide.guideText()).toContain('请先在 Safari 中打开本页')
  })

  it('click without a deferred prompt opens the Android Chrome ⋮ menu steps', () => {
    const guide = runInstallGuide({ ua: UA.androidChrome })
    guide.findBtn()?.onclick?.()
    const text = guide.guideText()
    expect(text).toContain('安装应用')
    expect(text).toContain('⋮')
    expect(text).toContain('添加到主屏幕')
  })

  it('other browsers get the switch-to-Chrome/Safari guidance', () => {
    const guide = runInstallGuide({ ua: UA.desktopFirefox })
    guide.findBtn()?.onclick?.()
    const text = guide.guideText()
    expect(text).toContain('Chrome')
    expect(text).toContain('Safari')
  })

  it('知道了 closes the guidance overlay', () => {
    const guide = runInstallGuide({ ua: UA.desktopFirefox })
    guide.findBtn()?.onclick?.()
    const overlay = guide.findGuide()
    expect(overlay).toBeDefined()
    const ok = overlay?.children[0]?.children.find(child => child.tagName === 'button')
    ok?.onclick?.()
    expect(guide.findGuide()).toBeUndefined()
    expect(guide.findBtn()).toBeDefined()
  })

  it('standalone display mode hides the entry entirely', () => {
    const guide = runInstallGuide({ ua: UA.androidChrome, standalone: true })
    expect(guide.findBtn()).toBeUndefined()
  })

  it('iOS navigator.standalone hides the entry entirely', () => {
    const guide = runInstallGuide({ ua: UA.iphoneSafari, iosStandalone: true })
    expect(guide.findBtn()).toBeUndefined()
  })

  it('a persisted installed flag hides the entry on later loads', () => {
    const guide = runInstallGuide({ ua: UA.androidChrome, installed: true })
    expect(guide.findBtn()).toBeUndefined()
  })

  it('a captured beforeinstallprompt installs in one tap without the overlay', async () => {
    const guide = runInstallGuide({ ua: UA.androidChrome })
    let prompted = 0
    let prevented = 0
    guide.fire('beforeinstallprompt', {
      preventDefault: () => { prevented += 1 },
      prompt: () => { prompted += 1 },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    })
    expect(prevented).toBe(1)
    guide.findBtn()?.onclick?.()
    expect(prompted).toBe(1)
    expect(guide.findGuide()).toBeUndefined()
    await flush()
    expect(guide.findBtn()).toBeUndefined()
  })

  it('a dismissed prompt keeps the button for a retry', async () => {
    const guide = runInstallGuide({ ua: UA.androidChrome })
    guide.fire('beforeinstallprompt', {
      preventDefault: () => {},
      prompt: () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    })
    guide.findBtn()?.onclick?.()
    await flush()
    expect(guide.findBtn()).toBeDefined()
  })

  it('appinstalled hides the button and persists the installed flag', () => {
    const guide = runInstallGuide({ ua: UA.androidChrome })
    expect(guide.findBtn()).toBeDefined()
    guide.fire('appinstalled', undefined)
    expect(guide.findBtn()).toBeUndefined()
    expect(guide.storage.get('dsh-bridge-pwa-installed')).toBe('1')
    const reload = runInstallGuide({ ua: UA.androidChrome, installed: true })
    expect(reload.findBtn()).toBeUndefined()
  })
})
