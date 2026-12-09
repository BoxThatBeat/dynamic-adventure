import { describe, expect, it } from 'vitest'
import { ACCESS_NOTE_MAX, AdminDecideRequestSchema, AdminSetFundingRequestSchema, RequestAccessRequestSchema, cleanAccessText } from './access'

describe('cleanAccessText (untrusted notes and names, M19)', () => {
  it('removes control and invisible formatting characters, keeps ordinary text and emoji', () => {
    expect(cleanAccessText('hi\u0000 there\u0007\u001b[31m', 100)).toBe('hi there[31m')
    expect(cleanAccessText('evil‮gnp.exe​﻿', 100)).toBe('evilgnp.exe')
    expect(cleanAccessText('Zoë 🐉 says hello', 100)).toBe('Zoë 🐉 says hello')
  })

  it('keeps single line breaks in notes (at most one blank line), none in names', () => {
    expect(cleanAccessText('one\r\n\r\n\r\n\r\ntwo three', 100, { multiline: true })).toBe('one\n\ntwo\nthree')
    expect(cleanAccessText('first\nsecond', 100)).toBe('first second')
    expect(cleanAccessText('  lots    of   space\t\there  ', 100)).toBe('lots of space here')
  })

  it('cuts to the limit on whole characters (no broken surrogate pairs) and leaves markup as plain text', () => {
    expect(Array.from(cleanAccessText('🐉'.repeat(400), ACCESS_NOTE_MAX))).toHaveLength(ACCESS_NOTE_MAX)
    expect(cleanAccessText('🐉'.repeat(400), ACCESS_NOTE_MAX)).not.toMatch(/[\uD800-\uDBFF]$/)
    expect(cleanAccessText('<img src=x onerror=alert(1)> [link](https://example.com)', 100)).toBe('<img src=x onerror=alert(1)> [link](https://example.com)')
    expect(cleanAccessText('\u0000​  ', 100)).toBe('')
  })
})

describe('access schemas', () => {
  it('requests carry only an optional note; admin calls cannot smuggle extra fields such as admin', () => {
    expect(RequestAccessRequestSchema.safeParse({}).success).toBe(true)
    expect(RequestAccessRequestSchema.safeParse({ note: 'x', admin: true }).success).toBe(false)
    expect(AdminDecideRequestSchema.safeParse({ uid: 'u', decision: 'approve_own', admin: true }).success).toBe(false)
    expect(AdminDecideRequestSchema.safeParse({ uid: 'u', decision: 'make_admin' }).success).toBe(false)
    expect(AdminSetFundingRequestSchema.safeParse({ email: 'a@example.com', funding: 'owner', admin: true }).success).toBe(false)
    expect(AdminSetFundingRequestSchema.safeParse({ email: 'a@example.com', funding: 'admin' }).success).toBe(false)
  })
})
