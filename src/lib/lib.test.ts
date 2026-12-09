import { describe, expect, it } from 'vitest'
import { toCallError } from './errors'
import { hrefFor, parseRoute } from './route'
import { timeAgo } from './time'

describe('toCallError', () => {
  it('keeps server messages and reads details.reason', () => {
    const e = toCallError({ code: 'functions/failed-precondition', message: 'You already have 5 saved adventures.', details: { reason: 'saves_full' } })
    expect(e).toEqual({ message: 'You already have 5 saved adventures.', reason: 'saves_full', code: 'failed-precondition', retryable: false, retryAfterMs: null, resetsAtMs: null, problem: null })
  })
  it('replaces bare code messages with friendly text and marks transient errors retryable', () => {
    expect(toCallError({ code: 'functions/internal', message: 'internal' })).toMatchObject({ message: expect.stringMatching(/went wrong/), retryable: true })
    expect(toCallError({ code: 'functions/unavailable', message: 'The storyteller is unavailable', details: { reason: 'storyteller_unavailable' } }).retryable).toBe(true)
    expect(toCallError({ code: 'functions/permission-denied', message: 'no' }).retryable).toBe(false)
    expect(toCallError(new Error('boom')).message).toBe('boom')
    expect(toCallError(null).message).toBe('Something went wrong.')
  })
  it('drops the HTTP status the Firebase SDK appends to messages', () => {
    const e = toCallError({ code: 'functions/resource-exhausted', message: "You're going a little fast. Try again in 2 seconds. [429]", details: { reason: 'rate_limited', retryAfterMs: 1800 } })
    expect(e).toMatchObject({ message: "You're going a little fast. Try again in 2 seconds.", retryable: true, retryAfterMs: 1800 })
    expect(toCallError({ code: 'functions/internal', message: 'internal [500]' }).message).toMatch(/went wrong on the server/)
  })
})

describe('routes', () => {
  it('parses and builds hash routes', () => {
    expect(parseRoute('')).toEqual({ name: 'saves' })
    expect(parseRoute('#/new')).toEqual({ name: 'new' })
    expect(parseRoute('#/play/abc_12-3')).toEqual({ name: 'play', adventureId: 'abc_12-3' })
    expect(parseRoute('#/play/../../x')).toEqual({ name: 'saves' })
    expect(hrefFor({ name: 'play', adventureId: 'a1' })).toBe('#/play/a1')
  })
})

describe('timeAgo', () => {
  it('formats relative times', () => {
    const now = 1_000_000_000_000
    expect(timeAgo(now - 10_000, now)).toBe('just now')
    expect(timeAgo(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe('3 h ago')
    expect(timeAgo(now - 30 * 3_600_000, now)).toBe('yesterday')
  })
})
