import { stringArg } from '../query-primitives.ts'

export const compareNames = new Intl.Collator('en').compare

const typeAliases = new Map([
  ['achievements', 'achievement'],
  ['areas', 'area'],
  ['creature', 'npc'],
  ['creatures', 'npc'],
  ['creature-spawn', 'npc-spawn'],
  ['creature-spawns', 'npc-spawn'],
  ['factions', 'faction'],
  ['gameobject', 'game-object'],
  ['gameobjects', 'game-object'],
  ['game-objects', 'game-object'],
  ['gameobject-spawn', 'game-object-spawn'],
  ['gameobject-spawns', 'game-object-spawn'],
  ['game-object-spawns', 'game-object-spawn'],
  ['instances', 'instance'],
  ['itemsets', 'item-set'],
  ['item-sets', 'item-set'],
  ['itemset', 'item-set'],
  ['items', 'item'],
  ['maps', 'map'],
  ['mounts', 'mount'],
  ['npc-spawns', 'npc-spawn'],
  ['npcs', 'npc'],
  ['pets', 'pet'],
  ['quests', 'quest'],
  ['spells', 'spell'],
  ['talents', 'talent'],
  ['trainers', 'trainer']
])

export function normalizeType(value: string): string {
  const type = stringArg(value, 'type')
  const normalized = type
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_]+/g, '-')
  return typeAliases.get(normalized) ?? (normalized || type)
}

export function normalizeTypes(types: string[] | undefined): string[] | undefined {
  if (types === undefined) {
    return undefined
  }
  if (!Array.isArray(types) || types.length === 0 || types.length > 1024) {
    throw new Error('types must contain 1 to 1024 record types')
  }
  return [...new Set(types.map(normalizeType))].toSorted()
}

export function placeholders(length: number): string {
  return Array(length).fill('?').join(', ')
}
