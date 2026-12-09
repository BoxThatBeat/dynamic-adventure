import { z } from 'zod'
import { TEXT_LIMITS } from './balance'
import { ItemProposalSchema, type ItemProposal } from './tools'
import { cloneJson, slugify, truncate } from './util'

/**
 * Crafting (M5). Two hotbar items are combined into one. The result is proposed once by the
 * LLM per *pair of item names* and cached in `adventures/{id}/recipes/{pairKey}`, so the same pair
 * gives the same item every time within an adventure. (M17: per adventure. Before M17 the cache
 * was the global `recipes/{pairKey}`, shared by every adventure; old saves still read it.)
 *
 * Budget rule: the cache stores the model's proposal as proposed (shape-checked, not clamped).
 * The engine clamps it to the *current* act budget every time it is used (`craft` →
 * `clampItem`), so a recipe first made in act 3 can never put an act-3 item into an act-1 hotbar.
 */

/** Normalised name used for recipe keys: "Rusty  Iron-Sword!" -> "rusty-iron-sword". */
export function recipeItemKey(name: string): string {
  return slugify(name, 40)
}

/**
 * Stable, order-independent key for the `recipes/{pairKey}` cache (per adventure since M17), built from the two
 * input item names (ids differ between adventures; names are what recur). Safe as a
 * Firestore document id.
 */
export function recipePairKey(nameA: string, nameB: string): string {
  const [a, b] = [recipeItemKey(nameA), recipeItemKey(nameB)].sort()
  return `${a}__${b}`
}

/** Bump to ignore every cached recipe (e.g. after a big change to the crafting prompt). */
export const RECIPE_VERSION = 1

/**
 * `adventures/{id}/recipes/{pairKey}` (legacy: `recipes/{pairKey}`): the cached result of combining two named items, or a cached refusal
 * (`result: null`, `refusal` says why), so a pair the model rejected is not asked again.
 * Only Functions write it; signed-in clients may read it.
 */
export const RecipeSchema = z.object({
  pairKey: z.string().min(3).max(90),
  /** The two input names as first combined (display only; the key is what matters). */
  inputs: z.array(z.string()).length(2),
  /** Unclamped proposal; clamped to the act budget on every use. null = refused. */
  result: ItemProposalSchema.nullable(),
  /** In-world reason the pair cannot be combined (refusals only). */
  refusal: z.string().max(300).nullable().default(null),
  /** Who proposed it: the crafting call (`llm`) or a story turn's craft_item (`turn`). */
  source: z.enum(['llm', 'turn']).default('llm'),
  version: z.int().min(1).default(RECIPE_VERSION),
  createdAtMs: z.number(),
  /** Best-effort counter of crafts made from this recipe (not transactional). */
  uses: z.int().min(0).default(0),
})
export type Recipe = z.infer<typeof RecipeSchema>

/**
 * A proposal made fit for the global cache: exit keys are adventure-specific (they point at
 * one adventure's exits), so a crafted item never carries them; texts are trimmed to the item
 * limits. Numbers are kept as proposed (the engine clamps per act on use).
 */
export function cacheableProposal(p: ItemProposal): ItemProposal {
  const { unlocksExitId: _exit, unlocksRoomId: _room, ...rest } = p
  // JSON round trip: Firestore rejects `undefined` values (absent optionals must stay absent).
  return cloneJson({
    ...rest,
    name: truncate(rest.name, TEXT_LIMITS.name) || 'Odd contraption',
    description: truncate(rest.description, TEXT_LIMITS.description),
    spritePrompt: truncate(rest.spritePrompt || rest.name, TEXT_LIMITS.prompt),
    tags: [...new Set(rest.tags)].slice(0, 8),
  })
}

export function newRecipe(
  nameA: string,
  nameB: string,
  outcome: { result: ItemProposal } | { refusal: string },
  source: Recipe['source'],
  nowMs: number,
): Recipe {
  const inputs = [nameA, nameB].sort((x, y) => recipeItemKey(x).localeCompare(recipeItemKey(y)))
  return {
    pairKey: recipePairKey(nameA, nameB),
    inputs,
    result: 'result' in outcome ? cacheableProposal(outcome.result) : null,
    refusal: 'refusal' in outcome ? truncate(outcome.refusal, 300) || 'They do not fit together.' : null,
    source,
    version: RECIPE_VERSION,
    createdAtMs: nowMs,
    uses: 0,
  }
}

/** A stored recipe the current code can use (unreadable or outdated docs count as misses). */
export function usableRecipe(raw: unknown): Recipe | null {
  const parsed = RecipeSchema.safeParse(raw)
  if (!parsed.success || parsed.data.version !== RECIPE_VERSION) return null
  return parsed.data
}
