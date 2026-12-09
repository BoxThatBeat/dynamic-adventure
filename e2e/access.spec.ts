import type { Page } from '@playwright/test'
import { expect, firestoreDocExists, invite, test, uninvite } from './fixtures'

/**
 * The guest list (allowlist). `npm run test:e2e` runs the Functions emulator with
 * EMULATOR_ENFORCE_ALLOWLIST=true, and the Firestore rules always require an entry, so these
 * behave as in production: every other spec's player is put on the list before signing in.
 */

/**
 * M19: someone not let in gets the request screen (ask the owner; see admin.spec.ts). Only people
 * the admin approved get the key screen (byok.spec.ts).
 */
const NOT_INVITED = /^Ask to play$/

/** Callable names and Firestore channel requests the page makes from now on. */
function watchTraffic(page: Page) {
  const callables: string[] = []
  const firestore: string[] = []
  page.on('request', (req) => {
    const url = req.url()
    const fn = /\/demo-dynamic-adventure\/[\w-]+\/(\w+)/.exec(url)?.[1]
    if (fn && req.method() === 'POST') callables.push(fn)
    if (/google\.firestore\.v1\.Firestore\/(Listen|Write)/.test(url)) firestore.push(url)
  })
  return { callables, firestore }
}

test.describe('the guest list', () => {
  test('a stranger sees only the request screen, with no game, key field, listeners or other calls; Check again lets them in once added', async ({ anon }) => {
    const { page } = anon
    const traffic = watchTraffic(page)
    await anon.signIn({ invited: false })
    await expect(page.getByRole('heading', { name: NOT_INVITED })).toBeVisible()
    await expect(page.getByTestId('not-invited-email')).toHaveText(anon.email)
    await expect(page.getByText(/invite-only/)).toBeVisible()
    await expect(page.getByLabel('Your Gemini API key')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Sign in with a different account' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New adventure' })).toHaveCount(0)

    // Deep links don't get past it either.
    for (const hash of ['#/new', '#/settings', '#/play/some-adventure']) {
      await page.goto(`/${hash}`)
      await expect(page.getByRole('heading', { name: NOT_INVITED })).toBeVisible()
      await expect(page.locator('#turn-input')).toHaveCount(0)
    }
    await page.goto('/#/')
    await expect(page.getByRole('heading', { name: NOT_INVITED })).toBeVisible()

    await anon.tap(page.getByRole('button', { name: 'Check again' }))
    await expect(page.getByRole('status').filter({ hasText: 'Still not let in' })).toBeVisible()

    // Only the access check was called; nothing listened to Firestore; no player documents exist.
    await page.waitForTimeout(500)
    expect(new Set(traffic.callables)).toEqual(new Set(['getAccess']))
    expect(traffic.firestore).toEqual([])
    const uid = await anon.uid()
    expect(await firestoreDocExists(`users/${uid}`)).toBe(false)

    await invite(anon.email)
    await anon.tap(page.getByRole('button', { name: 'Check again' }))
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
    await expect(page.getByTestId('save-count')).toContainText('0 / 5 save slots used')
  })

  test('from the request screen: sign out, or sign in with a different (invited) account', async ({ anon }) => {
    const { page } = anon
    await anon.signIn({ invited: false })
    await expect(page.getByRole('heading', { name: NOT_INVITED })).toBeVisible()
    await anon.tap(page.getByRole('button', { name: 'Sign out' }))
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()

    await anon.signIn({ invited: false })
    await expect(page.getByRole('heading', { name: NOT_INVITED })).toBeVisible()
    const other = anon.email.replace('@', '-invited@')
    await invite(other)
    const popup = page.waitForEvent('popup')
    await anon.tap(page.getByRole('button', { name: 'Sign in with a different account' }))
    await anon.pickNewGoogleAccount(await popup, other)
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible({ timeout: 30_000 })
  })

  test('an invited player gets in, whatever the letter case of their address', async ({ anon }) => {
    const { page } = anon
    const mixed = anon.email.replace(/^e2e|^[a-z]/, (m) => m.toUpperCase()).replace('@example.com', '@Example.COM')
    await invite(anon.email) // stored lower-cased, as the console instructions and the script do
    await anon.signIn({ invited: false, email: mixed })
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
    await expect(page.getByRole('heading', { name: NOT_INVITED })).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
  })

  test('a player taken off the list mid-session is switched to the request screen', async ({ game, consoleErrors }) => {
    const { page } = game
    // The refused callable answers HTTP 403, which Chromium logs as a console error.
    consoleErrors.allow(/status of 403/)
    await uninvite(game.email)
    await game.tap(game.newAdventureButton)
    await expect(page.getByRole('heading', { name: 'New adventure' })).toBeVisible()
    await page.getByRole('radio', { name: 'Fantasy' }).check()
    await game.tap(page.getByRole('button', { name: 'Begin' }))
    await expect(page.getByRole('heading', { name: NOT_INVITED })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('not-invited-email')).toHaveText(game.email)
    await expect(page.getByRole('heading', { name: 'New adventure' })).toHaveCount(0)
  })
})
