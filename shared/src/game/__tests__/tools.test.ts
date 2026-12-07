import { describe, expect, it } from 'vitest'
import { TOOL_NAMES, normalizeToolArgs, parseToolCall, simplifyJsonSchema, toolDeclarations } from '../index'

const README_TOOLS = [
  'move',
  'create_room',
  'spawn_character',
  'speak',
  'give_item',
  'take_item',
  'use_item',
  'attack',
  'damage',
  'scar_room',
  'alter_character_appearance',
  'adjust_trust',
  'advance_act',
  'end_adventure',
]

describe('tool declarations', () => {
  const decls = toolDeclarations()

  it('covers every tool from the plan', () => {
    for (const name of README_TOOLS) expect(TOOL_NAMES).toContain(name)
    expect(decls.map((d) => d.name)).toEqual(TOOL_NAMES)
  })

  it('are plain object schemas Gemini accepts', () => {
    for (const d of decls) {
      expect(d.description.length).toBeGreaterThan(10)
      expect(d.parameters.type).toBe('object')
      const json = JSON.stringify(d.parameters)
      expect(json).not.toContain('$schema')
      expect(json).not.toContain('additionalProperties')
      expect(json).not.toContain('9007199254740991')
      // Value bounds make Gemini's constrained decoder refuse the schema ("too many states").
      for (const kw of ['maxLength', 'minLength', 'minimum', 'maximum', 'maxItems', 'minItems']) expect(json).not.toContain(`"${kw}"`)
      expect(d.parameters).not.toHaveProperty('anyOf')
      expect(d.parameters).not.toHaveProperty('oneOf')
      expect(JSON.parse(json)).toEqual(d.parameters)
    }
  })

  it('drop value bounds but keep property names that look like keywords', () => {
    expect(
      simplifyJsonSchema({
        type: 'object',
        properties: { format: { type: 'string', maxLength: 5 }, n: { type: 'number', minimum: 0, maximum: 3 }, xs: { type: 'array', maxItems: 2, items: { type: 'string', enum: ['a'] } } },
        required: ['format'],
        additionalProperties: false,
      }),
    ).toEqual({
      type: 'object',
      properties: { format: { type: 'string' }, n: { type: 'number' }, xs: { type: 'array', items: { type: 'string', enum: ['a'] } } },
      required: ['format'],
    })
  })

  it('can be limited to a subset', () => {
    expect(toolDeclarations(['move', 'speak']).map((d) => d.name)).toEqual(['move', 'speak'])
  })
})

describe('parseToolCall', () => {
  it('rejects unknown tools and bad arguments', () => {
    expect(parseToolCall({ name: 'teleport', args: {} })).toMatchObject({ ok: false, reason: expect.stringContaining('unknown tool') })
    expect(parseToolCall({ name: 'move', args: {} })).toMatchObject({ ok: false, reason: expect.stringContaining('exitId') })
  })

  it('normalises tag spellings and drops unknown tags instead of failing', () => {
    const r = parseToolCall({
      name: 'use_item',
      args: { itemId: 'item-1', intent: 'cut', stat: 'might', difficulty: 'easy', helpfulTags: ['Sharp', 'light source', 'sparkly'] },
    })
    expect(r).toMatchObject({ ok: true, call: { args: { helpfulTags: ['sharp', 'light_source'] } }, droppedTags: ['sparkly'] })
  })

  it('treats null as omitted', () => {
    expect(normalizeToolArgs({ a: null, b: 1 }).args).toEqual({ b: 1 })
    expect(parseToolCall({ name: 'attack', args: { attackerId: 'player', targetId: 'c', itemId: null } }).ok).toBe(true)
  })
})
