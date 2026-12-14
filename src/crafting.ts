import { professionRecipe } from './crafting/profession.ts'
import { ref } from './crafting/recipe.ts'
import { stringArg } from './query-primitives.ts'
import { statement } from './statements.ts'

import type { Issue, Recipe, Ref } from './crafting/recipe.ts'
import type { DatabaseSync } from 'node:sqlite'

interface CraftingArgs {
  id: string
  quantity?: number
  recipeChoices?: Record<string, string>
  buyItemIds?: string[]
}

interface Amount {
  item: Ref
  quantity: number
}

interface Craft {
  item: Ref
  spell: Ref
  requiredQuantity: number
  yieldPerCraft: number
  casts: number
  producedQuantity: number
  inputs: (Amount & { perCraft: number })[]
}

interface Plan {
  item: Ref | { id: string; name: null; source: null; locator: null }
  quantity: number
  status: 'complete' | 'incomplete' | 'unknown' | 'missing-entity'
  basis: string
  crafts: Craft[]
  shoppingList: Amount[]
  issues: Issue[]
}

interface Node extends Amount {
  recipe?: Recipe
}

export function craftingMaterials(db: DatabaseSync, args: CraftingArgs): Plan {
  const id = stringArg(args.id, 'id')
  const quantity = args.quantity ?? 1
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new RangeError('quantity must be a positive safe integer')
  }
  const choices = new Map(Object.entries(args.recipeChoices ?? {}))
  const buys = new Set(args.buyItemIds)
  if (choices.size > 64 || (args.buyItemIds?.length ?? 0) > 64) {
    throw new RangeError('At most 64 recipe choices and 64 buy items are supported')
  }
  for (const [item, spell] of choices) {
    stringArg(item, 'recipeChoices item ID')
    stringArg(spell, 'recipeChoices spell ID')
    if (buys.has(item)) {
      throw new Error('An item cannot be both bought and crafted')
    }
  }
  for (const item of buys) {
    stringArg(item, 'buyItemIds item ID')
  }
  if (buys.has(id)) {
    throw new Error('buyItemIds is only for intermediate items')
  }

  const itemQuery = statement(
    db,
    `SELECT id, name, source, locator, json_extract(detail, '$.stackable') AS stack
    FROM records WHERE type = 'item' AND id = ?`
  )
  const result: Plan = {
    item: { id, name: null, source: null, locator: null },
    quantity,
    status: 'incomplete',
    basis:
      'Base profession yields, excluding bonuses, cooldowns, tools and character requirements. Shopping inputs are acquired as items, not necessarily for gold.',
    crafts: [],
    shoppingList: [],
    issues: []
  }
  const nodes = new Map<string, Node>()
  const active = new Set<string>()
  function visit(itemId: string): Issue | null {
    if (active.has(itemId)) {
      return { code: 'cycle', itemId, path: [...active, itemId] }
    }
    if (nodes.has(itemId)) {
      return null
    }
    if (nodes.size + active.size >= 256) {
      return { code: 'expansion-limit', itemId }
    }
    const row = itemQuery.get(itemId)
    if (!row) {
      if (itemId === id) {
        result.status = 'missing-entity'
      }
      return { code: 'missing-item', itemId }
    }
    const item = ref(row)
    if (itemId === id) {
      result.item = item
    }
    const recipe = buys.has(itemId) ? undefined : professionRecipe(db, row, choices.get(itemId))
    if (recipe && 'code' in recipe) {
      return recipe
    }
    if (recipe) {
      active.add(itemId)
      for (const reagent of recipe.reagents.keys()) {
        const issue = visit(reagent)
        if (issue) {
          return issue
        }
      }
      active.delete(itemId)
    } else if (itemId === id) {
      result.status = 'unknown'
      return { code: 'no-indexed-recipe', itemId }
    }
    nodes.set(itemId, { item, recipe, quantity: itemId === id ? quantity : 0 })
    return null
  }
  const issue = visit(id)
  if (issue) {
    result.issues.push(issue)
    return result
  }

  return planMaterials(nodes, result)
}

function planMaterials(nodes: Map<string, Node>, result: Plan): Plan {
  const crafts: Craft[] = []
  const shoppingList: Amount[] = []
  const ordered = [...nodes.values()]
  for (let i = ordered.length - 1; i >= 0; i--) {
    const { item, recipe, quantity: requiredQuantity } = ordered[i]
    if (!recipe) {
      shoppingList.push({ item, quantity: requiredQuantity })
      continue
    }
    const { spell, yieldPerCraft, reagents } = recipe
    const casts = Math.ceil(requiredQuantity / yieldPerCraft)
    const producedQuantity = casts * yieldPerCraft
    const inputs: Craft['inputs'] = []
    if (!Number.isSafeInteger(producedQuantity)) {
      result.issues.push({ code: 'quantity-overflow', itemId: item.id, spells: [spell] })
      return result
    }
    for (const [key, perCraft] of reagents) {
      const n = casts * perCraft
      const input = nodes.get(key)
      if (!input) {
        throw new Error(`Missing validated reagent ${key}`)
      }
      input.quantity += n
      if (!Number.isSafeInteger(input.quantity)) {
        result.issues.push({ code: 'quantity-overflow', itemId: key, spells: [spell] })
        return result
      }
      inputs.push({ item: input.item, perCraft, quantity: n })
    }
    crafts.push({ item, spell, requiredQuantity, yieldPerCraft, casts, producedQuantity, inputs })
  }
  return { ...result, status: 'complete', crafts: crafts.toReversed(), shoppingList }
}
