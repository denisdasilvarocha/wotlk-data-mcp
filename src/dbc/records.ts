import { writeDbcLinks } from '../dbc-links.ts'
import { references } from './layout.ts'
import { readRows } from './rows.ts'

import type { CatalogWriter } from '../catalog-types.ts'
import type { DbcFields } from '../dbc-links.ts'
import type { DbcFile } from './input.ts'
import type { Layout, Reference } from './layout.ts'

const nameFields: Record<string, string[]> = {
  Achievement: ['Title_lang'],
  Achievement_Criteria: ['Description_lang'],
  AreaTable: ['AreaName_lang'],
  AttackAnimTypes: ['AnimName'],
  HolidayDescriptions: ['Description_lang'],
  ItemClass: ['ClassName_lang'],
  ItemSubClass: ['DisplayName_lang'],
  Map: ['MapName_lang'],
  MapDifficulty: ['Difficultystring'],
  SkillLine: ['DisplayName_lang'],
  TerrainType: ['TerrainDesc'],
  WorldMapArea: ['AreaName'],
  WorldSafeLocs: ['AreaName_lang']
}

const summaryFields: Record<string, string[]> = {
  Achievement: ['Points', 'Faction', 'Instance_ID'],
  Achievement_Criteria: ['Type', 'Quantity', 'Asset_ID'],
  AreaTable: ['ContinentID', 'ParentAreaID', 'ExplorationLevel'],
  CharTitles: ['Name1_lang'],
  DungeonEncounter: ['MapID', 'Difficulty', 'OrderIndex'],
  Faction: ['ReputationIndex'],
  LFGDungeons: ['MapID', 'Difficulty', 'MinLevel', 'MaxLevel'],
  Map: ['InstanceType', 'ExpansionID', 'MaxPlayers'],
  MapDifficulty: ['MapID', 'Difficulty', 'MaxPlayers'],
  SkillLine: ['CategoryID'],
  Spell: ['NameSubtext_lang', 'SpellLevel', 'SchoolMask'],
  Talent: ['TabID', 'TierID', 'ColumnIndex'],
  TalentTab: ['ClassMask', 'RaceMask', 'CategoryEnumID'],
  TaxiNodes: ['ContinentID', 'Pos'],
  WorldMapArea: ['MapID', 'AreaID']
}

function selectName(fields: DbcFields, keys: string[]): string {
  for (const key of keys) {
    const value = fields[key]
    if (typeof value === 'string' && value.trim()) {
      return value
    }
  }
  return ''
}

function namesFromRelated(
  table: string,
  fields: DbcFields,
  names: Map<string, Map<number, string>>
): string | undefined {
  switch (table) {
    case 'Holidays':
      return names.get('HolidayNames')?.get(Number(fields.HolidayNameID))
    case 'GlyphProperties':
      return names.get('Spell')?.get(Number(fields.SpellID))
    case 'SkillLineAbility':
      return names.get('Spell')?.get(Number(fields.Spell))
    case 'Talent': {
      const ranks = fields.SpellRank
      return Array.isArray(ranks) ? names.get('Spell')?.get(Number(ranks[0])) : undefined
    }
    default:
      return undefined
  }
}

function writeReferences(
  fromType: string,
  links: Reference[],
  fields: DbcFields,
  id: string,
  source: string,
  writer: CatalogWriter
): void {
  for (const { name, relation, toType, allowsZero } of links) {
    const fieldValue = fields[name]
    const isArray = Array.isArray(fieldValue)
    const count = isArray ? fieldValue.length : 1
    for (let index = 0; index < count; index += 1) {
      const value = isArray ? fieldValue[index] : fieldValue
      if (typeof value === 'number' && (value > 0 || (allowsZero && value === 0))) {
        writer.link({
          fromType,
          fromId: id,
          relation,
          toType,
          toId: String(value),
          source,
          detail: isArray ? { slot: index + 1 } : undefined
        })
      }
    }
  }
}

type WriteTable = (data: DbcFile, layout: Layout, source: string) => void

export function createTableWriter(writer: CatalogWriter): WriteTable {
  const summonProperties = new Map<number, DbcFields>()
  const names = new Map([
    ['HolidayDescriptions', new Map<number, string>()],
    ['HolidayNames', new Map<number, string>()],
    ['Spell', new Map<number, string>()]
  ])
  return function writeTable(data, layout, source): void {
    const { table, type } = layout
    const tableNames = names.get(table)
    const links = references(layout)
    const namesToCheck = nameFields[table] ?? [
      'Name_lang',
      'Name',
      'DisplayName_lang',
      'Title_lang'
    ]
    const summaryKeys = summaryFields[table] ?? []
    readRows(data, layout, (id, locator, fields, unverified) => {
      const relatedName = namesFromRelated(table, fields, names)
      const fieldName = selectName(fields, namesToCheck)
      const name = (relatedName ?? fieldName).trim() || `${table} #${id}`
      tableNames?.set(Number(id), table === 'HolidayDescriptions' ? fieldName.trim() : name)
      if (table === 'SummonProperties') {
        summonProperties.set(Number(id), fields)
      }

      const details: Record<string, unknown> = unverified ? { ...fields, unverified } : fields
      if (table === 'Holidays') {
        const description = names
          .get('HolidayDescriptions')
          ?.get(Number(fields.HolidayDescriptionID))
        if (description) {
          details.Description_lang = description
        }
      }

      const summary: DbcFields = {}
      for (const key of summaryKeys) {
        summary[key] = fields[key]
      }
      writer.record({ type, id, name, source, locator, summary, detail: details })
      writeReferences(type, links, fields, id, source, writer)
      writeDbcLinks(table, id, fields, source, writer, summonProperties)
    })
  }
}
