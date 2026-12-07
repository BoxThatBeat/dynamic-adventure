import { setAllowlistLookup } from '../../src/access/allowlist'

/**
 * Integration setup (every file gets a fresh module graph): the suites written before the guest
 * list admit every test player, so they need no allowlist entries (their beforeEach wipes
 * Firestore). The guard still runs and still checks the token (email, verified, Google).
 * allowlist.int.test.ts restores the real Firestore lookup and tests enforcement end to end.
 */
setAllowlistLookup(async () => true)
