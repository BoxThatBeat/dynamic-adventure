import { z } from 'zod'
import { ItemProposalSchema } from './tools'
import { slugify } from './util'

/** Normalised name used for recipe keys: "Rusty  Iron-Sword!" -> "rusty-iron-sword". */
export function recipeItemKey(name: string): string {
  return slugify(name, 40)
}

/**
 * Stable, order-independent key for the global `recipes/{pairKey}` cache, built from the two
 * input item names (ids differ between adventures; names are what recur). Safe as a
 * Firestore document id.
 */
export function recipePairKey(nameA: string, nameB: string): string {
  const [a, b] = [recipeItemKey(nameA), recipeItemKey(nameB)].sort()
  return `${a}__${b}`
}

/** Cached crafting result. The result is re-clamped to the current act budget on every use. */
export const RecipeSchema = z.object({
  pairKey: z.string().min(3).max(90),
  inputs: z.array(z.string()).length(2),
  result: ItemProposalSchema,
  createdAtMs: z.number(),
  uses: z.int().min(0),
})
export type Recipe = z.infer<typeof RecipeSchema>
