import type { Browser, Page, TestInfo } from '@playwright/test'
import { Game, expect, firestoreDocExists, inviteAdmin, resetRequestCaps, test } from './fixtures'

/**
 * M19: access requests and the admin page, at phone and desktop sizes, with access enforced as in
 * production. Two people in two browser contexts: a stranger who asks to play, and the admin
 * (an `admin: true` entry, as `npm run allowlist -- admin` writes it) who answers on the page.
 * The emulator runs MockGemini only.
 */

const fakeKey = () => `AIzaFAKE-e2e-admin-${Math.random().toString(36).slice(2, 12).padEnd(10, 'q')}-NOTREAL`

/** A second person on the same kind of device, in their own browser context (own sign-in). */
async function secondPerson(browser: Browser, testInfo: TestInfo, label: string): Promise<{ game: Game; close: () => Promise<void> }> {
  const use = testInfo.project.use
  const context = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport,
    deviceScaleFactor: use.deviceScaleFactor,
    isMobile: use.isMobile,
    hasTouch: use.hasTouch,
    userAgent: use.userAgent,
  })
  const page = await context.newPage()
  const game = new Game(page, use.hasTouch === true, `${testInfo.project.name} ${label}`)
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 30_000 })
  return { game, close: () => context.close() }
}

async function signInAdmin(admin: Game): Promise<void> {
  await inviteAdmin(admin.email)
  await admin.signIn({ invited: false })
  await expect(admin.page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
}

async function openAdminPage(admin: Game): Promise<void> {
  await admin.tap(admin.page.getByTestId('admin-link'))
  await expect(admin.page.getByRole('heading', { name: 'Who can play' })).toBeVisible()
  await expect(admin.page.getByRole('heading', { name: /^Requests/ })).toBeVisible()
}

async function sendRequest(game: Game, note?: string): Promise<void> {
  const { page } = game
  await expect(page.getByRole('heading', { name: 'Ask to play' })).toBeVisible()
  await expect(page.getByTestId('not-invited-email')).toHaveText(game.email)
  if (note) await page.getByLabel(/A note for the owner/).fill(note)
  await resetRequestCaps()
  await game.tap(page.getByRole('button', { name: 'Request access' }))
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible()
  await expect(page.getByTestId('request-status')).toContainText('Request sent — you’ll get in once it’s approved')
}

const personCard = (admin: Game, email: string) => admin.page.locator(`[data-testid=admin-person][data-email="${email}"]`)
const requestCard = (admin: Game, email: string) => admin.page.getByTestId('admin-request').filter({ hasText: email })

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${testInfo.project.name}-${name}.png`, fullPage: true })
}

/** Submit a key on the key screen (the field empties on submit; see byok.spec.ts submitKey). */
async function submitKey(game: Game, key: string): Promise<void> {
  const field = game.page.getByLabel('Your Gemini API key')
  await field.fill(key)
  await game.tap(game.page.getByRole('button', { name: 'Use my key' }))
  await expect.poll(() => field.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(''))).toBe('')
}

test.describe('access requests and the admin page', () => {
  test('a stranger asks (note shown as plain text), the admin approves for their own key, they add a key and play; the admin switches who pays and back, then revokes: locked out, key deleted, adventure kept', async ({
    anon,
    browser,
    consoleErrors,
  }, testInfo) => {
    test.setTimeout(240_000)
    // After the revoke the requester's open listeners may be refused before the page notices.
    consoleErrors.allow(/Missing or insufficient permissions|permission-denied|status of 403/)
    const { page } = anon
    await anon.signIn({ invited: false })
    await sendRequest(anon, 'Hi, it’s <b>Rae</b> from book club https://example.com')
    await shot(page, testInfo, 'request-sent')
    // The request is kept on the server: a reload still says so.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible({ timeout: 30_000 })

    const { game: admin, close } = await secondPerson(browser, testInfo, 'admin')
    try {
      await signInAdmin(admin)
      await expect(admin.page.getByTestId('admin-badge')).toHaveText(/^[1-9]\d*\+?$/)
      await openAdminPage(admin)
      const card = requestCard(admin, anon.email)
      await expect(card.getByTestId('admin-request-note')).toHaveText('Hi, it’s <b>Rae</b> from book club https://example.com')
      await expect(card.locator('b, a')).toHaveCount(0)
      await shot(admin.page, testInfo, 'admin-requests')
      await admin.tap(card.getByRole('button', { name: /Approve — their own key/ }))
      await expect(admin.page.getByTestId('admin-notice')).toContainText('approved to play on their own key')
      await expect(card).toHaveCount(0)
      const person = personCard(admin, anon.email)
      await expect(person.getByRole('radio', { name: 'Plays on their own key' })).toHaveAttribute('aria-checked', 'true')
      await expect(person.getByTestId('admin-has-key')).toHaveText(/^No/)

      // Approved: Check again brings the key screen with the guide, then play on their own key.
      await anon.tap(page.getByRole('button', { name: 'Check again' }))
      await expect(page.getByRole('heading', { name: 'Play with your own Gemini key' })).toBeVisible()
      await expect(page.getByTestId('key-guide').locator('summary')).toHaveText(/How to create a key/)
      await submitKey(anon, fakeKey())
      await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible({ timeout: 30_000 })
      const adventureId = await anon.newAdventure()
      const uid = await anon.uid()

      await admin.page.reload()
      await expect(person.getByTestId('admin-has-key')).toHaveText('Yes', { timeout: 30_000 })
      await expect(person.getByTestId('admin-usage')).toContainText('1 turns')
      await shot(admin.page, testInfo, 'admin-people')

      // Switch to my key: asks first and names the cost. Back to their own key: no question.
      await admin.tap(person.getByRole('radio', { name: 'Plays on my key (I pay)' }))
      const dialog = admin.page.getByRole('alertdialog')
      await expect(dialog).toContainText('billed to your Gemini key')
      await shot(admin.page, testInfo, 'admin-pay-confirm')
      await admin.tap(dialog.getByRole('button', { name: 'Yes, I’ll pay' }))
      await expect(person.getByRole('radio', { name: 'Plays on my key (I pay)' })).toHaveAttribute('aria-checked', 'true')
      await expect(person.getByTestId('admin-has-key')).toHaveText('Yes (unused while you pay)')
      await admin.tap(person.getByRole('radio', { name: 'Plays on their own key' }))
      await expect(admin.page.getByRole('alertdialog')).toHaveCount(0)
      await expect(person.getByRole('radio', { name: 'Plays on their own key' })).toHaveAttribute('aria-checked', 'true')

      // Revoke (asks first): gone from the page, their key deleted, their adventure kept.
      await admin.tap(person.getByRole('button', { name: 'Revoke access' }))
      await expect(admin.page.getByRole('alertdialog')).toContainText('adventures are kept')
      await admin.tap(admin.page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }))
      await expect(person).toHaveCount(0)
      expect(await firestoreDocExists(`byokKeys/${uid}`)).toBe(false)
      expect(await firestoreDocExists(`adventures/${adventureId}`)).toBe(true)

      // What they see: the request screen, saying their access was removed, even on a deep link.
      await page.goto(`/#/play/${adventureId}`)
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Ask to play' })).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('request-status')).toContainText('removed your access')
      await expect(page.getByTestId('request-status')).toContainText('adventures are kept')
      await expect(page.getByRole('button', { name: 'Request access' })).toHaveCount(0)
      await expect(page.locator('#turn-input')).toHaveCount(0)
      await shot(page, testInfo, 'request-revoked')
    } finally {
      await close()
    }
  })

  test('the admin declines: the stranger sees "declined" (also after a reload) and cannot ask again yet', async ({ anon, browser }, testInfo) => {
    test.setTimeout(180_000)
    const { page } = anon
    await anon.signIn({ invited: false })
    await sendRequest(anon)
    const { game: admin, close } = await secondPerson(browser, testInfo, 'admin')
    try {
      await signInAdmin(admin)
      await openAdminPage(admin)
      const card = requestCard(admin, anon.email)
      await expect(card.getByText('No note.')).toBeVisible()
      await admin.tap(card.getByRole('button', { name: 'Decline' }))
      await admin.tap(admin.page.getByRole('alertdialog').getByRole('button', { name: 'Decline' }))
      await expect(card).toHaveCount(0)
    } finally {
      await close()
    }
    await anon.tap(page.getByRole('button', { name: 'Check again' }))
    await expect(page.getByTestId('request-status')).toContainText(/Your request was declined\. You can ask again after/)
    await page.reload()
    await expect(page.getByTestId('request-status')).toContainText('declined', { timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Request access' })).toHaveCount(0)
  })

  test('the admin page is the admin’s only: an invited player has no link and #/admin shows the saves screen, calling no admin callable', async ({ game }) => {
    const { page } = game
    const calls: string[] = []
    page.on('request', (req) => {
      const fn = /\/demo-dynamic-adventure\/[\w-]+\/(\w+)/.exec(req.url())?.[1]
      if (fn && req.method() === 'POST') calls.push(fn)
    })
    await expect(page.getByTestId('admin-link')).toHaveCount(0)
    await page.goto('/#/admin')
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
    await expect.poll(() => new URL(page.url()).hash).toBe('#/')
    await expect(page.getByRole('heading', { name: 'Who can play' })).toHaveCount(0)
    expect(calls.filter((c) => c.startsWith('admin'))).toEqual([])
  })
})
