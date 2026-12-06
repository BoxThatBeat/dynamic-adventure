/**
 * The M2 seam for image requests, implemented in M3 by ../images/prepare.ts: every persisting
 * transaction calls `prepareImageRequests(tx, world, requests)` after its reads and before its
 * writes, and saves the returned world. See that file for the cache/quota rules.
 */
export { prepareImageRequests, planImageRequests, type PrepareOptions, type PrepareResult } from '../images/prepare'
