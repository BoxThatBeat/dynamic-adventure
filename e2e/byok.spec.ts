import type { Page } from '@playwright/test'
import { FIRESTORE_URL, PROJECT_ID } from './env'
import { approveOwnKey, expect, firestoreDocExists, resetRequestCaps, test, type Game } from './fixtures'

/**
 * M18: bring your own Gemini key. `npm run test:e2e` enforces the guest list in the Functions
 * emulator (EMULATOR_ENFORCE_ALLOWLIST=true), so these players are strangers. M19: a stranger
 * first asks for access on the request screen; once approved to play on their own key (written
 * here as the admin page writes it; the page itself is driven in admin.spec.ts) they get in only
 * with a key. The emulator's model is MockGemini seen through MockKeyView (functions/src/gemini/
 * mockKeys.ts): no real Google call is made, and markers in the (obviously fake) key steer it —
 * "invalid" is refused by the free key check, "freetier" cannot draw pictures.
 */

// A random part, not taken from the address: since M19 the address is stored next to the key
// record (and in the entry and the request), so a key made from it would "leak" by construction.
const fakeKey = (_game: Game, marker = 'good') => `AIzaFAKE-e2e-${marker}-${Math.random().toString(36).slice(2, 12).padEnd(10, 'q')}-NOTREAL`

const KEY_SCREEN = /Play with your own Gemini key/

/** M19: ask on the request screen, get approved for their own key, Check again: the key screen. */
async function requestAndGetApproved(game: Game): Promise<void> {
  const { page } = game
  await expect(page.getByRole('heading', { name: 'Ask to play' })).toBeVisible()
  await expect(page.getByLabel('Your Gemini API key')).toHaveCount(0)
  await resetRequestCaps()
  await game.tap(page.getByRole('button', { name: 'Request access' }))
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible()
  await approveOwnKey(game.email, await game.uid())
  await game.tap(page.getByRole('button', { name: 'Check again' }))
  await expect(page.getByRole('heading', { name: KEY_SCREEN })).toBeVisible()
}

async function submitKey(game: Game, key: string): Promise<void> {
  const field = game.page.getByLabel('Your Gemini API key')
  await field.fill(key)
  await game.tap(game.page.getByRole('button', { name: 'Use my key' }))
  // The field is emptied on submit; a key accepted quickly takes the whole screen away first.
  // (evaluateAll never waits for the element, so a field that vanishes mid-check reads as empty.)
  await expect.poll(() => field.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(''))).toBe('')
}

/** Every document in the Firestore emulator (read past the rules), as JSON text. */
async function allFirestoreText(): Promise<string> {
  const base = `${FIRESTORE_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents`
  const headers = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
  const out: string[] = []
  const walk = async (parent: string) => {
    const ids = (await (await fetch(`${base}${parent}:listCollectionIds`, { method: 'POST', headers, body: JSON.stringify({ pageSize: 500 }) })).json()) as { collectionIds?: string[] }
    for (const id of ids.collectionIds ?? []) {
      let pageToken = ''
      do {
        const res = (await (await fetch(`${base}${parent}/${id}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}`, { headers })).json()) as {
          documents?: { name: string }[]
          nextPageToken?: string
        }
        for (const d of res.documents ?? []) {
          out.push(JSON.stringify(d))
          await walk(`/${d.name.split('/documents/')[1]}`)
        }
        pageToken = res.nextPageToken ?? ''
      } while (pageToken)
    }
  }
  await walk('')
  return out.join('\n')
}

function keyFragments(key: string): string[] {
  return [key, key.slice(0, -4), ...Array.from({ length: key.length - 11 }, (_, i) => key.slice(i, i + 12))]
}

async function storageText(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
}

test.describe('your own Gemini key', () => {
  test('an approved stranger adds a key (a refused one first), plays with pictures, sees ••••last4 in Settings, removes it and is locked out; the key is stored nowhere readable', async ({ anon }) => {
    test.setTimeout(240_000)
    const { page } = anon
    await anon.signIn({ invited: false })
    await requestAndGetApproved(anon)
    const guide = page.getByTestId('key-guide')
    await expect(guide).not.toHaveAttribute('open')
    await expect(guide.locator('summary')).toHaveText(/How to create a key/)
    await expect(guide.getByText(/Set up billing/).first()).toBeHidden()
    await anon.tap(guide.locator('summary'))
    await expect(guide).toHaveAttribute('open')
    await expect(guide.getByText(/Set up billing/).first()).toBeVisible()

    // A key Google refuses (the free list call says so): an error, still on the key screen.
    await submitKey(anon, fakeKey(anon, 'invalid'))
    await expect(page.getByRole('alert').filter({ hasText: /Google didn’t accept/ })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: KEY_SCREEN })).toBeVisible()

    // A good one lets them in.
    const key = fakeKey(anon)
    await submitKey(anon, key)
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible({ timeout: 30_000 })
    const adventureId = await anon.newAdventure()
    await anon.turn('look around')
    await anon.toScene()
    await anon.sceneSettled()

    // Settings: the masked key and the date, Replace and Remove.
    await page.goto('/#/settings')
    await expect(page.getByTestId('key-summary')).toHaveText(new RegExp(`^Your key ••••${key.slice(-4)}, added .+`))
    await expect(page.getByRole('button', { name: 'Replace' })).toBeVisible()
    expect(await page.content()).not.toContain(key.slice(0, -4))
    expect(await storageText(page)).not.toContain(key.slice(0, 16))

    // Nothing anywhere in Firestore holds the key or a piece of it (it is encrypted in byokKeys).
    const uid = await anon.uid()
    expect(await firestoreDocExists(`byokKeys/${uid}`)).toBe(true)
    const everything = await allFirestoreText()
    expect(everything).toContain(`byokKeys/${uid}`)
    expect(keyFragments(key).filter((f) => everything.includes(f))).toEqual([])

    // Remove: asked first, then back to the key screen; the adventure stays stored.
    await anon.tap(page.getByRole('button', { name: 'Remove' }))
    await anon.tap(page.getByRole('button', { name: 'Remove key' }))
    await expect(page.getByRole('heading', { name: KEY_SCREEN })).toBeVisible({ timeout: 30_000 })
    expect(await firestoreDocExists(`byokKeys/${uid}`)).toBe(false)
    expect(await firestoreDocExists(`adventures/${adventureId}`)).toBe(true)
    await page.goto(`/#/play/${adventureId}`)
    await expect(page.getByRole('heading', { name: KEY_SCREEN })).toBeVisible()
    await expect(page.locator('#turn-input')).toHaveCount(0)
  })

  test('a free-tier key: the story plays, and the pictures say why they are missing (with the way to the key settings)', async ({ anon }) => {
    test.setTimeout(240_000)
    const { page } = anon
    await anon.signIn({ invited: false })
    await requestAndGetApproved(anon)
    await submitKey(anon, fakeKey(anon, 'freetier'))
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible({ timeout: 30_000 })
    await anon.newAdventure()
    const entry = await anon.turn('look around')
    await expect(entry).not.toBeEmpty()
    await anon.toScene()
    const note = anon.scene.getByTestId('key-picture-problem')
    await expect(note).toHaveText(/free tier/, { timeout: 60_000 })
    await expect(anon.scene.getByTestId('key-problem-link')).toBeVisible()
    await anon.tap(anon.scene.getByTestId('key-problem-link'))
    await expect(page.getByTestId('key-problem')).toHaveText(/free tier/)
  })
})
