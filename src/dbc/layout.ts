import layouts from '../dbc-layouts.json' with { type: 'json' }

const localizedColumns = 17
const zeroMapReferences = new Set([
  'Continent',
  'ContinentID',
  'MapID',
  'CorpseMapID',
  'DisplayMapID'
])

const types: Record<string, string> = {
  Achievement_Criteria: 'achievement-criteria',
  AreaTable: 'area',
  BattlemasterList: 'battleground',
  CharTitles: 'title',
  ChrClasses: 'class',
  ChrRaces: 'race',
  CurrencyTypes: 'currency',
  GameObjectDisplayInfo: 'game-object-display-info',
  Holidays: 'holiday',
  Item: 'item-client',
  LFGDungeons: 'lfg-dungeon',
  SpellItemEnchantment: 'enchant',
  TaxiNodes: 'taxi-node',
  WorldSafeLocs: 'world-safe-location'
}

const naturalKeys: Record<string, string[]> = {
  AttackAnimTypes: ['AnimID'],
  CharBaseInfo: ['RaceID', 'ClassID'],
  ItemClass: ['ClassID'],
  ItemSubClass: ['ClassID', 'SubClassID'],
  TerrainType: ['TerrainID']
}

const customLinks: Record<string, string[]> = {
  ItemSet: ['ItemID', 'SetSpellID', 'RequiredSkill'],
  Spell: ['Reagent', 'EffectTriggerSpell'],
  SkillLineAbility: ['SkillLine', 'Spell'],
  ItemExtendedCost: ['ItemID'],
  FactionTemplate: ['FactionGroup'],
  LFGDungeons: ['Faction'],
  SpellItemEnchantment: ['EffectArg']
}

const worldTargets: Record<string, string> = {
  Creature: 'npc',
  GameObject: 'game-object',
  GameObjects: 'game-object',
  Item: 'item',
  Quest: 'quest'
}

export interface DbcField {
  name: string
  code: string
  count: number
  stride: number
  columns: number
  offset: number
  uncertain: boolean
  key: boolean
  target?: string
  targetKey?: string
}

export interface Layout {
  table: string
  type: string
  fields: DbcField[]
  keys: string[]
  columns: number
  width: number
  types: string[]
}

function kebabCase(value: string): string {
  return value
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase()
}

function compileLayout(table: string, declarations: string[]): Layout {
  const fields: DbcField[] = []
  let width = 0
  let columns = 0
  for (const declaration of declarations) {
    const [rawName, format, ...annotations] = declaration.split(' ')
    const [code, rawCount] = format.split('[')
    const count = rawCount ? Number.parseInt(rawCount, 10) : 1
    const columnSpan = code === 'l' ? localizedColumns : 1
    const stride = code.endsWith('8') ? 1 : 4 * columnSpan
    const reference = annotations.find((value) => value.includes('::'))
    const [target, targetKey] = reference?.split('::') ?? []
    fields.push({
      name: rawName.replace(/\?$/, ''),
      code,
      count,
      stride,
      columns: columnSpan,
      offset: width,
      uncertain: rawName.endsWith('?'),
      key: annotations.includes('key'),
      target,
      targetKey
    })
    width += stride * count
    columns += columnSpan * count
  }

  const type = types[table] ?? kebabCase(table)
  return {
    table,
    type,
    fields,
    keys: naturalKeys[table] ?? fields.filter((field) => field.key).map((field) => field.name),
    columns,
    width,
    types: table === 'Spell' ? [type, 'mount', 'companion', 'pet'] : [type]
  }
}

export const schema = new Map(
  Object.entries(layouts.tables).map(([table, columns]) => [
    table.toLowerCase(),
    compileLayout(table, columns)
  ])
)

function targetType(table: string, key: string): string | undefined {
  if (Object.hasOwn(worldTargets, table) && key === 'ID') {
    return worldTargets[table]
  }
  const target = schema.get(table.toLowerCase())
  if (target) {
    return target.keys.length === 1 && target.keys[0] === key ? target.type : undefined
  }
  return key === 'ID' ? kebabCase(table) : undefined
}

export interface Reference {
  name: string
  relation: string
  toType: string
  allowsZero: boolean
}

export function references(layout: Layout): Reference[] {
  const links: Reference[] = []
  for (const field of layout.fields) {
    if (!field.target || !field.targetKey || customLinks[layout.table]?.includes(field.name)) {
      continue
    }
    const toType = targetType(field.target, field.targetKey)
    if (toType === undefined) {
      continue
    }
    const allowsZero =
      (toType === 'map' && zeroMapReferences.has(field.name)) ||
      (field.target === 'ItemClass' && field.targetKey === 'ClassID')

    links.push({ name: field.name, relation: kebabCase(field.name), toType, allowsZero })
  }
  return links
}
