import type { CallableRequest } from 'firebase-functions/v2/https'

/** ID-token claims of a player signed in with Google whose address Google has verified. */
export function googleToken(uid: string, email = `${uid}@example.com`): Record<string, unknown> {
  return { uid, sub: uid, email, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: { email: [email] } } }
}

/**
 * A CallableRequest as the Functions runtime would pass it after verifying the ID token. With a
 * uid the caller is a Google user `<uid>@example.com` (verified); `token` overrides claims.
 * Without a uid the caller is not signed in.
 */
export function callableRequest(data: unknown, uid?: string, token: Record<string, unknown> = {}): CallableRequest {
  return {
    data,
    rawRequest: {} as CallableRequest['rawRequest'],
    acceptsStreaming: false,
    ...(uid && { auth: { uid, token: { ...googleToken(uid), ...token } as never, rawToken: 'test' } }),
  } as CallableRequest
}
