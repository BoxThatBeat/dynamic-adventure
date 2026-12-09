import { z } from 'zod'

/**
 * M19 — who may play, and on whose Gemini key. Three levels, the owner being the only gate:
 *
 *  - `owner`    owner-funded: plays on the owner's Gemini key. An `allowlist/{email}` entry with
 *               no `funding` field (every entry made before M19, and every `npm run allowlist --
 *               add`) or `funding: 'owner'`.
 *  - `approved` approved by the admin to play on their own key only: an entry with
 *               `funding: 'own'`. They must add a key (M18) before they can play.
 *  - `none`     any other Google account: may send one access request, nothing else.
 *
 * One document per person decides all of it: `allowlist/{lower-cased email}` (see
 * shared/src/firestore.ts COLLECTIONS.allowlist for its fields). The server guard, the admin page,
 * `npm run allowlist` and the Firestore rules all read that one document, so they cannot disagree.
 */
export const ACCESS_LEVELS = ['owner', 'approved', 'none'] as const
export type AccessLevel = (typeof ACCESS_LEVELS)[number]

/** Whose Gemini key an admitted person plays on: the owner's, or their own. */
export const FUNDINGS = ['owner', 'own'] as const
export type Funding = (typeof FUNDINGS)[number]

// ---------------------------------------------------------------- untrusted text

/** Longest note a requester may leave for the owner (after cleaning). */
export const ACCESS_NOTE_MAX = 300
/** Longest raw note the callable accepts (it is cleaned and cut to ACCESS_NOTE_MAX). */
export const ACCESS_NOTE_INPUT_MAX = 2000
/** Longest display name kept from the requester's Google profile. */
export const ACCESS_NAME_MAX = 80

/**
 * Clean text a stranger wrote (their note, their Google display name) before it is stored or
 * shown: control characters and invisible formatting characters (zero-width, bidirectional
 * overrides) removed, line breaks kept only when `multiline` (at most one blank line in a row),
 * spaces trimmed, cut to `max` characters (whole code points). The result is shown only as plain
 * text: never as HTML or markdown, and links in it are not made clickable.
 */
export function cleanAccessText(raw: string, max: number, { multiline = false }: { multiline?: boolean } = {}): string {
  let s = raw.normalize('NFC').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/\t/g, ' ')
  // C0/C1 control characters except the line feed, then invisible format characters.
  // oxlint-disable-next-line no-control-regex -- removing control characters is the point
  s = s.replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '').replace(/[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g, '')
  if (!multiline) s = s.replace(/\n+/g, ' ')
  s = s
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return Array.from(s).slice(0, max).join('').trim()
}

// ---------------------------------------------------------------- requests

/**
 * An access request's state, as its sender is told it (`getAccess` answers it; nobody can read
 * the stored request from a client):
 *  - `pending`  sent, waiting for the admin;
 *  - `declined` the admin said no (a new request is possible from `retryAtMs`);
 *  - `revoked`  they had access and the admin took it away (same cool-off).
 * (An approved request is not reported: the person is then simply let in.)
 */
export const ACCESS_REQUEST_STATES = ['pending', 'declined', 'revoked'] as const
export type AccessRequestState = (typeof ACCESS_REQUEST_STATES)[number]

export const AccessRequestSummarySchema = z.object({
  status: z.enum(ACCESS_REQUEST_STATES),
  createdAtMs: z.number(),
  decidedAtMs: z.number().nullable(),
  /** Declined / revoked: when a new request may be sent (may already be past). Null while pending. */
  retryAtMs: z.number().nullable(),
})
export type AccessRequestSummary = z.infer<typeof AccessRequestSummarySchema>

/** Ask the owner for access. The note is optional and untrusted (see cleanAccessText). */
export const RequestAccessRequestSchema = z.object({ note: z.string().max(ACCESS_NOTE_INPUT_MAX).optional() }).strict()
export type RequestAccessRequest = z.infer<typeof RequestAccessRequestSchema>

export const RequestAccessResponseSchema = z.object({
  /** Already let in (owner-funded or approved): nothing was stored. */
  admitted: z.boolean(),
  request: AccessRequestSummarySchema.nullable(),
})
export type RequestAccessResponse = z.infer<typeof RequestAccessResponseSchema>

// ---------------------------------------------------------------- admin page

/** A pending request, as the admin page shows it. `name` and `note` are untrusted plain text. */
export const AdminRequestRowSchema = z.object({
  uid: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  note: z.string(),
  createdAtMs: z.number(),
})
export type AdminRequestRow = z.infer<typeof AdminRequestRowSchema>

/** Today's use (UTC day) of the per-player daily allowances. */
export const UsageTodaySchema = z.object({ turns: z.number(), images: z.number(), voice: z.number(), music: z.number() })
export type UsageToday = z.infer<typeof UsageTodaySchema>

/** Someone with access (an allowlist entry), as the admin page shows them. */
export const AdminPersonRowSchema = z.object({
  email: z.string(),
  name: z.string().nullable(),
  funding: z.enum(FUNDINGS),
  /** Has the admin flag (set only by `npm run allowlist -- admin`); read-only on the page. */
  admin: z.boolean(),
  /** The caller's own entry (read-only on the page: no lock-out). */
  self: z.boolean(),
  /** Tied to one account (approved through a request); false for entries made with the script. */
  bound: z.boolean(),
  /** Has a working key of their own stored (yes/no only, never any detail of the key). */
  hasKey: z.boolean(),
  /** Approved on the page (null for entries made with the script or by hand). */
  approvedAtMs: z.number().nullable(),
  /** When the entry was made (the script stores this too; null for hand-made entries). */
  addedAtMs: z.number().nullable(),
  /** The script's `--note` (the admin's own words). */
  note: z.string().nullable(),
  usage: UsageTodaySchema.nullable(),
})
export type AdminPersonRow = z.infer<typeof AdminPersonRowSchema>

export const AdminListAccessRequestSchema = z.object({}).strict()
export const AdminListAccessResponseSchema = z.object({
  requests: z.array(AdminRequestRowSchema),
  people: z.array(AdminPersonRowSchema),
  pendingCount: z.number(),
  /** More rows exist than the page shows (it shows at most `limits`). */
  truncated: z.object({ requests: z.boolean(), people: z.boolean() }),
  limits: z.object({ requests: z.number(), people: z.number() }),
})
export type AdminListAccessResponse = z.infer<typeof AdminListAccessResponseSchema>

export const ADMIN_DECISIONS = ['approve_own', 'approve_owner', 'decline'] as const
export type AdminDecision = (typeof ADMIN_DECISIONS)[number]

const UidSchema = z.string().min(1).max(128)
const EmailSchema = z.string().min(3).max(320)

export const AdminDecideRequestSchema = z.object({ uid: UidSchema, decision: z.enum(ADMIN_DECISIONS) }).strict()
export type AdminDecideRequest = z.infer<typeof AdminDecideRequestSchema>
export const AdminDecideResponseSchema = z.object({
  ok: z.literal(true),
  /** `already_member`: the address already had access; their entry was left as it was. */
  outcome: z.enum(['approved', 'declined', 'already_member']),
})
export type AdminDecideResponse = z.infer<typeof AdminDecideResponseSchema>

export const AdminSetFundingRequestSchema = z.object({ email: EmailSchema, funding: z.enum(FUNDINGS) }).strict()
export type AdminSetFundingRequest = z.infer<typeof AdminSetFundingRequestSchema>

export const AdminRevokeAccessRequestSchema = z.object({ email: EmailSchema }).strict()
export type AdminRevokeAccessRequest = z.infer<typeof AdminRevokeAccessRequestSchema>
export const AdminRevokeAccessResponseSchema = z.object({ ok: z.literal(true), keyDeleted: z.boolean() })
export type AdminRevokeAccessResponse = z.infer<typeof AdminRevokeAccessResponseSchema>

export const AdminOkResponseSchema = z.object({ ok: z.literal(true) })
export type AdminOkResponse = z.infer<typeof AdminOkResponseSchema>
