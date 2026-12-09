import { setAccountLookup } from '../../src/callables/admin'
import { setAllowlistLookup } from '../../src/access/allowlist'
import { setUidIdentityLookup } from '../../src/gemini/resolve'

/**
 * Integration setup (every file gets a fresh module graph): the suites written before the guest
 * list admit every test player, so they need no allowlist entries (their beforeEach wipes
 * Firestore). The guard still runs and still checks the token (email, verified, Google).
 * allowlist.int.test.ts and byok.int.test.ts restore the real Firestore lookup and test
 * enforcement end to end.
 *
 * M18: background jobs decide whose key pays from the adventure owner's uid, looked up in Firebase
 * Auth (not running here): every uid is the verified Google user `<uid>@example.com`, as in
 * test/request.ts googleToken.
 */
setAllowlistLookup(async () => true)
setUidIdentityLookup(async (uid) => ({ email: `${uid}@example.com`, emailVerified: true, google: true }))

/**
 * M19: the admin page looks up accounts by address in Firebase Auth (not running here) for usage
 * counters and names: every test address `<uid>@example.com` belongs to the account `<uid>`.
 */
setAccountLookup(async (emails) => new Map(emails.map((email) => [email, { uid: email.split('@')[0]!, name: null }])))
