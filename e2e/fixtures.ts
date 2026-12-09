import { test as base, expect, type Locator, type Page } from '@playwright/test'
import { FIRESTORE_URL, PROJECT_ID } from './env'

export { expect }

/**
 * Console errors that are expected in these runs and say nothing about the app: the offline
 * test cuts the network, the rate-limit test gets HTTP 429 from the callable, and media calls
 * made before the first gesture are refused by the autoplay policy (the app retries later).
 */
const EXPECTED_CONSOLE_ERRORS = [/net::ERR_/, /ERR_INTERNET_DISCONNECTED/, /Could not reach Cloud Firestore backend/, /status of 429/, /NotAllowedError/]

export interface AudioPlay {
  kind: 'theme' | 'voice'
  src: string
}
export interface AudioLog {
  plays: AudioPlay[]
  ended: AudioPlay[]
  errors: string[]
}

/**
 * Headless Chromium plays media silently, so the tests watch HTMLMediaElement.play() calls and
 * 'ended' events instead (plus the audio engine's state, exposed as window.__fyoaThemes in
 * emulator builds only, and the speakLine network calls).
 */
function audioProbe() {
  const w = window as unknown as { __audio: AudioLog & { lastTheme: HTMLMediaElement | null } }
  w.__audio = { plays: [], ended: [], errors: [], lastTheme: null }
  const original = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    // src, not currentSrc: right after `el.src = url` currentSrc still names the previous clip.
    const src = this.src
    // The engine's unlock trick plays a silent data: URI; only real clips count.
    if (src && !src.startsWith('data:')) {
      const entry: AudioPlay = { kind: src.includes('themes') ? 'theme' : 'voice', src }
      w.__audio.plays.push(entry)
      if (entry.kind === 'theme') w.__audio.lastTheme = this
      this.addEventListener('ended', () => w.__audio.ended.push(entry), { once: true })
    }
    const p = original.call(this)
    if (src && !src.startsWith('data:')) p?.catch?.((e: unknown) => w.__audio.errors.push(String(e)))
    return p
  }
}

let userCounter = 0

/** One player in one browser page, with the helpers every spec uses. */
export class Game {
  readonly email: string
  readonly name: string

  constructor(
    readonly page: Page,
    /** The phone project: taps instead of clicks. */
    readonly touch: boolean,
    label: string,
  ) {
    const unique = `${Date.now().toString(36)}-${process.pid}-${++userCounter}`
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
    this.email = `${slug}-${unique}@example.com`
    this.name = `E2E ${label}`.slice(0, 60)
  }

  /** Tap on the phone project, click on desktop. */
  tap(target: Locator, timeout?: number): Promise<void> {
    const opts = timeout ? { timeout } : undefined
    return this.touch ? target.tap(opts) : target.click(opts)
  }

  /**
   * The phone project plays the phone layout (M16): the scene alone with a Story button, and
   * everything else (log, input, hotbar, header numbers, sound, saves link) in a full-screen
   * transcript that slides up over it. Desktop has the scene and the story side by side.
   */
  get phone(): boolean {
    return this.touch
  }
  /** The phone's transcript overlay (absent on desktop). */
  get transcript(): Locator {
    return this.page.getByTestId('transcript')
  }
  get storyButton(): Locator {
    return this.page.getByTestId('story-button')
  }
  /** The transcript's "back to the scene" button. */
  get sceneButton(): Locator {
    return this.page.getByTestId('scene-button')
  }
  /** The bar with the title, numbers and sound button (desktop header; the transcript's top bar on a phone). */
  get header(): Locator {
    return this.phone ? this.page.getByTestId('transcript-bar') : this.page.locator('header').first()
  }

  /** Phone: open the transcript (no-op if open, and on desktop, where the story is always there). */
  async story(): Promise<void> {
    if (!this.phone) return
    if ((await this.transcript.getAttribute('data-open')) !== 'true') await this.tap(this.storyButton)
    await expect(this.transcript).toHaveAttribute('data-open', 'true')
    await expect(this.transcript).toBeInViewport({ ratio: 0.99 })
  }

  /** Phone: close the transcript to see the scene (no-op if closed, and on desktop). */
  async toScene(): Promise<void> {
    if (!this.phone) return
    if ((await this.transcript.getAttribute('data-open')) === 'true') await this.tap(this.sceneButton)
    await expect(this.transcript).toHaveAttribute('data-open', 'false')
    await expect(this.storyButton).toBeVisible()
  }

  /** The game screen is up (after a reload, coming back from settings…): the input on desktop, the scene with its Story button (or the open transcript) on a phone. */
  async ready(timeout = 30_000): Promise<void> {
    if (!this.phone) {
      await expect(this.input).toBeVisible({ timeout })
      return
    }
    await expect(this.page.locator('[data-layout=phone]')).toBeVisible({ timeout })
    await expect(this.storyButton.or(this.input).filter({ visible: true }).first()).toBeVisible({ timeout })
  }

  /**
   * A point on the scene's picture with nothing tappable on it (no hotspot, sprite, bubble or
   * button), well clear of the Story button: a tap there is "tap the picture" (M16 Look). Clear
   * for 16 px around too: a touch tap is a finger, and the browser moves a tap in a thin gap
   * between two hotspots onto the nearer one.
   */
  async emptyScenePoint(): Promise<{ x: number; y: number }> {
    const point = await this.page.evaluate(() => {
      const scene = document.querySelector('[data-testid=scene]')!.getBoundingClientRect()
      const busy = 'button, a, [role=dialog], [data-testid=speech-bubble], [data-testid=speech-chip], [data-testid=hotspot], figure, [data-testid=enemy-hp], [data-testid=phone-scene-bar], h2'
      const empty = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y)
        return !!el && !!el.closest('[data-testid=scene]') && !el.closest(busy)
      }
      const R = 16
      for (let y = scene.top + scene.height * 0.15; y < scene.bottom - 140; y += 17) {
        for (let x = scene.left + 30; x < scene.right - 30; x += 23) {
          if ([[0, 0], [-R, 0], [R, 0], [0, -R], [0, R], [-R, -R], [R, R], [-R, R], [R, -R]].every(([dx, dy]) => empty(x + dx!, y + dy!))) return { x, y }
        }
      }
      return null
    })
    if (!point) throw new Error('no empty spot on the scene')
    return point
  }

  /**
   * Show (or hide) what can be tapped: the Look button on desktop, a tap on an empty part of the
   * picture on a phone (M16). Waits until the scene says so.
   */
  async look(on = true): Promise<void> {
    if (!this.phone) {
      const button = this.page.getByRole('button', { name: on ? 'Look for things to examine' : 'Stop looking' })
      await this.tap(button)
      return
    }
    await this.toScene()
    const scene = this.page.locator('[data-looking]')
    if ((await scene.getAttribute('data-looking')) !== String(on)) {
      const { x, y } = await this.emptyScenePoint()
      await this.page.touchscreen.tap(x, y)
    }
    await expect(scene).toHaveAttribute('data-looking', String(on))
  }

  get input(): Locator {
    return this.page.locator('#turn-input')
  }
  get sendButton(): Locator {
    return this.page.getByRole('button', { name: 'Send', exact: true })
  }
  get entries(): Locator {
    return this.page.getByTestId('log-entry')
  }
  get lastEntry(): Locator {
    return this.entries.last()
  }
  get scene(): Locator {
    return this.page.getByTestId('scene')
  }
  get hotbar(): Locator {
    return this.page.getByTestId('hotbar')
  }
  get callError(): Locator {
    return this.page.getByTestId('call-error')
  }
  /** The saves screen's "New adventure" button. */
  get newAdventureButton(): Locator {
    return this.page.getByRole('button', { name: 'New adventure' })
  }
  hotbarItem(name: string | RegExp): Locator {
    return this.hotbar.getByRole('button', { name: typeof name === 'string' ? new RegExp(`^${escapeRe(name)}`) : name })
  }

  /**
   * Sign in through the Auth emulator's fake Google account picker (a popup), as a brand-new user.
   * `npm run test:e2e` enforces the guest list (EMULATOR_ENFORCE_ALLOWLIST=true), so the address
   * is put on it first unless `invited: false`. `email` overrides the player's address.
   */
  async signIn({ invited = true, email = this.email }: { invited?: boolean; email?: string } = {}): Promise<void> {
    const { page } = this
    if (invited) await invite(email)
    if (!/^http/.test(page.url())) await page.goto('/')
    const button = page.getByRole('button', { name: 'Sign in with Google' })
    const popupPromise = page.waitForEvent('popup')
    await button.click()
    await this.pickNewGoogleAccount(await popupPromise, email)
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 30_000 })
  }

  /** In the emulator's fake Google account picker: add a new account with this address. */
  async pickNewGoogleAccount(popup: Page, email: string): Promise<void> {
    // The emulator's account picker wires its buttons up after load: a click that comes too
    // early does nothing, so click until the new-account form shows.
    await popup.waitForLoadState('load')
    const emailInput = popup.locator('#email-input')
    await expect(async () => {
      if (!(await emailInput.isVisible())) await popup.getByText('Add new account').click()
      await expect(emailInput).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    await emailInput.fill(email)
    await popup.locator('#display-name-input').fill(this.name)
    await popup.getByRole('button', { name: /sign in with google/i }).click()
  }

  /** From the saves screen: create an adventure and wait for its opening. Returns its id. */
  async newAdventure({ preset = 'Fantasy', premise }: { preset?: string; premise?: string } = {}): Promise<string> {
    const { page } = this
    await this.tap(this.newAdventureButton)
    await expect(page.getByRole('heading', { name: 'New adventure' })).toBeVisible()
    await page.getByRole('radio', { name: preset }).check()
    if (premise) await page.getByLabel(/Premise/).fill(premise)
    await this.tap(page.getByRole('button', { name: 'Begin' }))
    // Creating runs the setup call and the first transaction in a cold functions emulator; then the
    // loading screen shows the opening to read until the first scene is complete (M14), and the
    // player starts the game.
    const start = page.getByRole('button', { name: 'Start playing' })
    if (process.env.E2E_SHOTS_DIR) {
      await expect(start).toBeVisible({ timeout: 90_000 })
      await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${base.info().project.name}-loading-intro.png` })
    }
    await this.tap(start, 90_000)
    // Desktop: the story beside the scene. Phone (M16): the scene alone, the story one tap away.
    await this.ready(15_000)
    await expect(this.entries.first()).toBeAttached()
    const id = /#\/play\/([A-Za-z0-9_-]+)/.exec(page.url())?.[1]
    if (!id) throw new Error(`not on a game page: ${page.url()}`)
    return id
  }

  /** Number (`n`) of the newest log entry, 0 when there is none. */
  async lastN(): Promise<number> {
    const ns = await this.entries.evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-n') ?? 0)))
    return ns.length ? Math.max(...ns) : 0
  }

  /** Type a line, send it, wait until its log entry is in and the game is idle again. */
  async turn(text: string): Promise<Locator> {
    const before = await this.lastN()
    await this.story()
    await this.input.fill(text)
    await this.tap(this.sendButton)
    await this.waitForStep(before)
    return this.lastEntry
  }

  /** Tap something that makes a step (combat button, hotspot, Combine…) and wait for its log entry. */
  async act(target: Locator): Promise<Locator> {
    const before = await this.lastN()
    await this.tap(target)
    await this.waitForStep(before)
    return this.lastEntry
  }

  /**
   * Wait until a log entry newer than `before` is shown and nothing is pending. If the server's
   * short-window rate limit refuses the step ("You're going a little fast"), wait as long as it
   * says and press Retry. (`npm run test:e2e` raises the burst size in the emulator, so this is a
   * safety net for runs against emulators started without EMULATOR_RATE_LIMIT_BURST.)
   */
  async waitForStep(before: number, timeout = 45_000): Promise<void> {
    const pending = this.page.locator('[data-testid=log-pending], [data-testid=action-pending]')
    for (let attempt = 0; attempt < 6; attempt++) {
      let state = 'waiting'
      await expect
        .poll(
          async () => {
            if (await this.callError.isVisible()) return (state = 'error')
            state = (await pending.count()) === 0 && (await this.lastN()) > before ? 'done' : 'waiting'
            return state
          },
          { timeout, message: `a log entry after #${before}` },
        )
        .not.toBe('waiting')
      if (state === 'done') return
      const message = (await this.callError.innerText()).trim()
      if (!/going a little fast/.test(message)) throw new Error(`the step failed: ${message}`)
      const seconds = Number(/(\d+) seconds/.exec(message)?.[1] ?? 1)
      // The server named the wait until its token bucket refills; retrying earlier only fails again.
      await this.page.waitForTimeout(seconds * 1000 + 250)
      await this.tap(this.callError.getByRole('button', { name: 'Retry' }))
    }
    throw new Error('still rate limited after 6 retries')
  }

  /**
   * The scene has its background loaded (no cross-fade in progress, no "Painting / Updating /
   * Redrawing" chip) and at least `sprites` character sprites loaded.
   */
  async sceneSettled({ sprites = 0, timeout = 60_000 }: { sprites?: number; timeout?: number } = {}): Promise<void> {
    const bg = this.scene.locator('[data-testid=scene-background] img')
    await expect(bg.and(this.page.locator('[data-layer=shown]'))).toHaveCount(1, { timeout })
    await expect(bg).toHaveCount(1, { timeout })
    await expect(this.scene.getByRole('status').filter({ hasText: /Painting|Updating|Redrawing/ })).toHaveCount(0, { timeout })
    if (sprites > 0) {
      await expect.poll(() => this.scene.locator('figure img[data-layer=shown]').count(), { timeout, message: `${sprites} sprite(s) loaded` }).toBeGreaterThanOrEqual(sprites)
    }
  }

  /** src of the background picture on show. */
  backgroundSrc(): Promise<string | null> {
    return this.scene.locator('[data-testid=scene-background] img[data-layer=shown]').getAttribute('src')
  }

  /** The signed-in user's uid (Firebase Auth keeps it in IndexedDB). */
  uid(): Promise<string> {
    return this.page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const open = indexedDB.open('firebaseLocalStorageDb')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const all = open.result.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll()
            all.onerror = () => reject(all.error)
            all.onsuccess = () => {
              const row = (all.result as { fbase_key: string; value: { uid: string } }[]).find((r) => r.fbase_key.startsWith('firebase:authUser:'))
              if (row) resolve(row.value.uid)
              else reject(new Error('no signed-in user in IndexedDB'))
            }
          }
        }),
    )
  }

  audio(): Promise<AudioLog> {
    return this.page.evaluate(() => {
      const a = (window as unknown as { __audio: AudioLog }).__audio
      return { plays: [...a.plays], ended: [...a.ended], errors: [...a.errors] }
    })
  }

  /** Open the in-game sound panel. */
  async openSoundPanel(): Promise<Locator> {
    await this.story()
    const panel = this.page.getByRole('group', { name: 'Sound and settings' })
    if (!(await panel.isVisible())) await this.tap(this.page.getByTestId('sound-button'))
    await expect(panel).toBeVisible()
    return panel
  }
}

/**
 * Write straight into the Firestore emulator, bypassing the security rules (the emulator's
 * "owner" token). Used only to set up states that are slow to reach by playing.
 */
export async function patchFirestoreDoc(path: string, fields: Record<string, unknown>, mask: string[]): Promise<void> {
  const params = mask.map((m) => `updateMask.fieldPaths=${encodeURIComponent(m)}`).join('&')
  const res = await fetch(`${FIRESTORE_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}?${params}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  if (!res.ok) throw new Error(`Firestore emulator PATCH ${path}: ${res.status} ${await res.text()}`)
}

/** Put an address on the guest list (`allowlist/{lower-cased email}`) in the Firestore emulator. */
export async function invite(email: string): Promise<void> {
  await patchFirestoreDoc(`allowlist/${encodeURIComponent(email.trim().toLowerCase())}`, { note: { stringValue: 'e2e' } }, ['note'])
}

/** M19: give an address the admin page, as `npm run allowlist -- admin` does (an owner-funded entry with `admin: true`). */
export async function inviteAdmin(email: string): Promise<void> {
  await patchFirestoreDoc(`allowlist/${encodeURIComponent(email.trim().toLowerCase())}`, { note: { stringValue: 'e2e admin' }, admin: { booleanValue: true } }, ['note', 'admin'])
}

/**
 * M19: approve an account to play on its own key, writing exactly what the admin page's approval
 * writes (`funding: 'own'` tied to the account's uid). The admin page itself is driven in
 * admin.spec.ts; other specs use this stand-in so they need no second browser.
 */
export async function approveOwnKey(email: string, uid: string): Promise<void> {
  await patchFirestoreDoc(`allowlist/${encodeURIComponent(email.trim().toLowerCase())}`, { funding: { stringValue: 'own' }, uid: { stringValue: uid } }, ['funding', 'uid'])
}

/**
 * M19: the access-request caps (`accessMeta/requests`: 20 new requests a day and 50 waiting, for
 * everyone together) are shared by every test of a run in the one emulator. Specs that send a
 * request reset the counters first, so repeated runs (`--repeat-each`) never meet the cap.
 */
export async function resetRequestCaps(): Promise<void> {
  await patchFirestoreDoc('accessMeta/requests', { createdToday: { integerValue: '0' }, pending: { integerValue: '0' } }, ['createdToday', 'pending'])
}

/** Take an address off the guest list in the Firestore emulator. */
export async function uninvite(email: string): Promise<void> {
  const res = await fetch(`${FIRESTORE_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/allowlist/${encodeURIComponent(email.trim().toLowerCase())}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer owner' },
  })
  if (!res.ok) throw new Error(`Firestore emulator DELETE allowlist/${email}: ${res.status} ${await res.text()}`)
}

/** Does this document exist in the Firestore emulator (read with the owner token, past the rules)? */
export async function firestoreDocExists(path: string): Promise<boolean> {
  const res = await fetch(`${FIRESTORE_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } })
  if (res.status === 404) return false
  if (!res.ok) throw new Error(`Firestore emulator GET ${path}: ${res.status} ${await res.text()}`)
  return true
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface Fixtures {
  /** Fails the test on uncaught page errors and unexpected console errors; `allow` adds a pattern. */
  consoleErrors: { allow: (pattern: RegExp) => void }
  /** A not-yet-signed-in player on the sign-in screen. */
  anon: Game
  /** A brand-new signed-in player (on the guest list) on the saves screen. */
  game: Game
}

// (Fixture bodies call their second argument `provide`, not Playwright's usual `use`: the React
// hooks lint rule would take `use(...)` for React's hook.)
export const test = base.extend<Fixtures>({
  context: async ({ context }, provide) => {
    await context.addInitScript(audioProbe)
    await provide(context)
  },
  consoleErrors: [
    async ({ page }, provide) => {
      const allowed = [...EXPECTED_CONSOLE_ERRORS]
      const errors: string[] = []
      page.on('console', (m) => {
        if (m.type() === 'error' && !allowed.some((re) => re.test(m.text()))) errors.push(m.text())
      })
      page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`))
      await provide({ allow: (re) => allowed.push(re) })
      expect(errors, 'console errors during the test').toEqual([])
    },
    { auto: true },
  ],
  anon: async ({ page }, provide, testInfo) => {
    const game = new Game(page, testInfo.project.use.hasTouch === true, `${testInfo.project.name} ${testInfo.title}`)
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 30_000 })
    await provide(game)
  },
  game: async ({ anon }, provide) => {
    await anon.signIn()
    await expect(anon.page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
    await provide(anon)
  },
})
