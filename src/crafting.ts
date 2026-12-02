import { parseObject, stringArg, textColumn } from './query-primitives.ts'

import type { Row } from './query-primitives.ts'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'

interface CraftingArgs {
  id: string
  quantity?: number
  recipeChoices?: Record<string, string>
  buyItemIds?: string[]
}

interface Ref {
  id: string
  name: string
  source: string
  locator: string
}

interface Recipe {
  spell: Ref
  yieldPerCraft: number
  reagents: Map<string, number>
}

interface Node {
  item: Ref
  recipe?: Recipe
}

interface Issue {
  code: string
  itemId: string
  spells?: Ref[]
  spellId?: string
  castItemId?: string
  path?: string[]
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

function ref(row: Row): Ref {
  return {
    id: textColumn(row, 'id'),
    name: textColumn(row, 'name'),
    source: textColumn(row, 'source'),
    locator: textColumn(row, 'locator')
  }
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function recipeFrom(row: Row, itemId: string, stack: SQLOutputValue): Recipe | Issue {
  const spell = ref(row)
  function problem(code: string): Issue {
    return { code, itemId, spells: [spell] }
  }
  if (!row.detail) {
    return problem('missing-spell-evidence')
  }
  const fields = parseObject(row, 'detail')
  const { Effect, EffectItemType, Reagent, ReagentCount } = fields
  if (!Array.isArray(Effect) || !Array.isArray(EffectItemType)) {
    return problem('unknown-yield')
  }
  const slot = Effect.findIndex(
    (effect, i) => effect === 24 && String(EffectItemType[i]) === itemId
  )
  // Other effects may consume the result, award byproducts or trigger a script.
  if (slot < 0 || Effect.some((effect, i) => i !== slot && effect !== 0)) {
    return problem('unknown-yield')
  }
  function field(key: string): unknown {
    const values = fields[key]
    return Array.isArray(values) ? values[slot] : undefined
  }
  const base = field('EffectBasePoints')
  const die = field('EffectDieSides')
  const perLevel = field('EffectRealPointsPerLevel')
  const perCombo = field('EffectPointsPerCombo')
  if (
    !integer(base) ||
    !integer(die) ||
    typeof perLevel !== 'number' ||
    typeof perCombo !== 'number'
  ) {
    return problem('unknown-yield')
  }
  if ((die !== 0 && die !== 1) || perLevel !== 0 || perCombo !== 0) {
    return problem('variable-yield')
  }
  const count = base + die
  if (!integer(count) || count < 0 || (count > 1 && (!integer(stack) || stack < 1))) {
    return problem('unknown-yield')
  }
  // CalcValue adds no roll for a zero-sided die. DoCreateItem clamps to [1, stack size].
  const yieldPerCraft = count <= 1 ? 1 : Math.min(count, Number(stack))
  if (
    !Array.isArray(Reagent) ||
    !Array.isArray(ReagentCount) ||
    Reagent.length > 8 ||
    Reagent.length !== ReagentCount.length
  ) {
    return problem('unknown-reagents')
  }
  const reagents = new Map<string, number>()
  for (const [i, id] of Reagent.entries()) {
    const n: unknown = ReagentCount[i]
    if (id === 0 && n === 0) {
      continue
    }
    if (!integer(id) || id <= 0 || !integer(n) || n <= 0) {
      return problem('unknown-reagents')
    }
    const key = String(id)
    const sum = (reagents.get(key) ?? 0) + n
    if (!integer(sum)) {
      return problem('quantity-overflow')
    }
    reagents.set(key, sum)
  }
  if (!reagents.size) {
    return problem('unknown-reagents')
  }
  return { spell, yieldPerCraft, reagents }
}

export function craftingMaterials(db: DatabaseSync, args: CraftingArgs): Plan {
  const id = stringArg(args.id, 'id')
  const quantity = args.quantity ?? 1
  if (!integer(quantity) || quantity < 1) {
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

  const itemQuery =
    db.prepare(`SELECT id, name, source, locator, json_extract(detail, '$.stackable') AS stack
    FROM records WHERE type = 'item' AND id = ?`)
  const consumedCaster = db.prepare(`SELECT from_id FROM links
    WHERE to_type = 'spell' AND to_id = ? AND from_type = 'item' AND relation = 'spell'
      AND json_extract(detail, '$.trigger') IN (0, 5)
      AND json_extract(detail, '$.charges') < 0 ORDER BY from_id LIMIT 1`)
  // SkillLineAbility membership distinguishes profession recipes (including cooking, first aid and
  // smelting) from quest effects, item-use conversions and conjuring with the same output.
  const recipes = db.prepare(`SELECT DISTINCT l.from_id AS id, s.name, s.source, s.locator, s.detail
    FROM links l LEFT JOIN records s ON s.type = 'spell' AND s.id = l.from_id
    WHERE l.to_type = 'item' AND l.to_id = ? AND l.from_type = 'spell' AND l.relation = 'creates-item'
      AND EXISTS (SELECT 1 FROM links a JOIN links k ON k.from_type = a.from_type AND k.from_id = a.from_id
        WHERE a.to_type = 'spell' AND a.to_id = l.from_id AND a.from_type = 'skill-line-ability' AND a.relation = 'spell'
          AND k.relation = 'skill-line' AND k.to_type = 'skill-line'
          AND k.to_id IN ('129','164','165','171','185','186','197','202','333','755','773'))
    ORDER BY id LIMIT 33`)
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
  const ordered: Node[] = []
  let craftCount = 0
  function visit(itemId: string): Issue | null {
    if (active.has(itemId)) {
      return { code: 'cycle', itemId, path: [...active, itemId] }
    }
    if (nodes.has(itemId)) {
      return null
    }
    if (nodes.size >= 256) {
      return { code: 'expansion-limit', itemId }
    }
    const row = itemQuery.get(itemId)
    if (!row) {
      if (itemId === id) {
        result.status = 'missing-entity'
      }
      return { code: 'missing-item', itemId }
    }
    const node: Node = { item: ref(row) }
    nodes.set(itemId, node)
    if (itemId === id) {
      result.item = node.item
    }
    const choice = choices.get(itemId)
    if (itemId !== id && buys.has(itemId)) {
      ordered.push(node)
      return null
    }
    const candidates = recipes.all(itemId)
    if (candidates.length > 32) {
      return { code: 'recipe-limit', itemId }
    }
    if (!choice && candidates.length === 0) {
      if (itemId === id) {
        result.status = 'unknown'
        return { code: 'no-indexed-recipe', itemId }
      }
      ordered.push(node)
      return null
    }
    const selected = choice
      ? candidates.find((r) => r.id === choice)
      : candidates.length === 1
        ? candidates[0]
        : undefined
    const missing = choice ? selected : candidates.find((r) => r.name === null)
    if (missing?.name === null) {
      return { code: 'missing-spell-evidence', itemId, spellId: textColumn(missing, 'id') }
    }
    if (!selected) {
      return {
        code: choice ? 'invalid-recipe-choice' : 'alternate-recipes',
        itemId,
        spells: candidates.filter((r) => r.name !== null).map(ref)
      }
    }
    const caster = consumedCaster.get(textColumn(selected, 'id'))
    if (caster) {
      return {
        code: 'consumed-cast-item',
        itemId,
        spells: [ref(selected)],
        castItemId: textColumn(caster, 'from_id')
      }
    }
    const recipe = recipeFrom(selected, itemId, row.stack)
    if ('code' in recipe) {
      return recipe
    }
    node.recipe = recipe
    active.add(itemId)
    for (const reagent of recipe.reagents.keys()) {
      const issue = visit(reagent)
      if (issue) {
        return issue
      }
    }
    active.delete(itemId)
    ordered.push(node)
    craftCount++
    return null
  }
  const issue = visit(id)
  if (issue) {
    result.issues.push(issue)
    return result
  }

  // Reverse postorder visits every consumer before its reagents, even on shared subrecipes.
  // Round the pooled demand once per item, never once per path.
  const demand = new Map([[id, quantity]])
  const crafts: Craft[] = []
  const shoppingList: Amount[] = []
  for (let index = ordered.length - 1; index >= 0; index--) {
    const { item, recipe } = ordered[index]
    const requiredQuantity = demand.get(item.id)
    if (requiredQuantity === undefined) {
      throw new Error(`Missing recipe demand for ${item.id}`)
    }
    if (!recipe) {
      shoppingList.push({ item, quantity: requiredQuantity })
      continue
    }
    const { spell, yieldPerCraft, reagents } = recipe
    const casts = Math.ceil(requiredQuantity / yieldPerCraft)
    const producedQuantity = casts * yieldPerCraft
    const inputs: Craft['inputs'] = []
    if (!integer(producedQuantity)) {
      result.issues.push({ code: 'quantity-overflow', itemId: item.id, spells: [spell] })
      return result
    }
    for (const [key, perCraft] of reagents) {
      const n = casts * perCraft
      const total = (demand.get(key) ?? 0) + n
      if (!integer(total)) {
        result.issues.push({ code: 'quantity-overflow', itemId: key, spells: [spell] })
        return result
      }
      demand.set(key, total)
      const input = nodes.get(key)
      if (!input) {
        throw new Error(`Missing validated reagent ${key}`)
      }
      inputs.push({ item: input.item, perCraft, quantity: n })
    }
    crafts[--craftCount] = {
      item,
      spell,
      requiredQuantity,
      yieldPerCraft,
      casts,
      producedQuantity,
      inputs
    }
  }
  return { ...result, status: 'complete', crafts, shoppingList }
}
