import layouts from './dbc-layouts.json' with { type: 'json' }
import { build, openInput, readTable } from './dbc/input.ts'
import { schema } from './dbc/layout.ts'
import { createTableWriter } from './dbc/records.ts'

import type { CatalogWriter, Source } from './catalog-types.ts'
import type { Layout } from './dbc/layout.ts'

const purposes: Record<string, string> = {
  Achievement: 'Achievement names, descriptions, points, and prerequisites',
  Achievement_Criteria: 'Achievement criteria, assets, and conditions',
  AreaTable: 'Zones, parent areas, and continents',
  BattlemasterList: 'Battleground maps, level ranges, and group limits',
  CharBaseInfo: 'Supported race and class combinations',
  CharStartOutfit: 'Starting equipment sets by race, class, and sex',
  CharTitles: 'Male and female title text and title mask indices',
  ChrClasses: 'Playable classes, power types, and expansion requirements',
  ChrRaces: 'Playable races, models, faction templates, and cinematic sequences',
  CreatureFamily: 'Creature families, food, skills, and pet talent categories',
  CurrencyTypes: 'Currency items and currency tracking indices',
  DungeonEncounter: 'Dungeon and raid encounter names and progression indices',
  Faction: 'Factions and base reputation by race and class',
  FactionTemplate: 'Faction reaction relationships and masks',
  GemProperties: 'Gem enchantments and socket types',
  GlyphProperties: 'Glyph spells and slot flags',
  Holidays: 'Calendar events, schedules, and descriptions',
  ItemExtendedCost: 'Vendor costs paid with points, items, and rating requirements',
  ItemSet: 'Item set members and bonus spells at equipment thresholds',
  LFGDungeons: 'Dungeon Finder entries, difficulty, and level ranges',
  Lock: 'Item, spell, and skill requirements for locks and gathering nodes',
  Map: 'World, dungeon, raid, and battleground maps',
  MapDifficulty: 'Available map difficulties and player limits',
  SkillLine: 'Professions, weapon skills, and other skill lines',
  SkillLineAbility: 'Skill lines, spells, recipes, and learnability requirements',
  Spell: 'Spells, effects, reagents, products, and typed collectible evidence',
  SpellItemEnchantment: 'Item enchantments, effects, and requirements',
  Talent: 'Talent ranks, spell IDs, and prerequisites',
  TalentTab: 'Talent trees and eligible classes and pet categories',
  TaxiNodes: 'Taxi locations, maps, and mount models',
  TaxiPath: 'Taxi routes and fares',
  Vehicle: 'Vehicle seats and controls',
  VehicleSeat: 'Vehicle seat placement and movement fields',
  WorldMapArea: 'World map area bounds and map associations'
}

const excluded: Record<string, string> = {
  BannedAddons: 'Client add-on enforcement metadata',
  Cfg_Categories: 'Realm selection configuration',
  Cfg_Configs: 'Realm selection configuration',
  ChatProfanity: 'Client chat moderation list',
  GMSurveyAnswers: 'GM support survey interface',
  GMSurveyCurrentSurvey: 'GM support survey interface',
  GMSurveyQuestions: 'GM support survey interface',
  GMSurveySurveys: 'GM support survey interface',
  GMTicketCategory: 'GM support ticket interface',
  NamesProfanity: 'Client name moderation list',
  NamesReserved: 'Client reserved names list',
  SpamMessages: 'Client spam moderation list'
}

const dependentTypes: Record<string, string[]> = {
  HolidayDescriptions: ['holiday'],
  HolidayNames: ['holiday'],
  SummonProperties: ['companion', 'pet']
}

type DbcSource = Omit<Source, 'status' | 'rows' | 'sha256' | 'reason'>

function describeSource(
  table: string,
  input: string,
  revision: string,
  layout: Layout | undefined
): DbcSource {
  return {
    id: `dbc:${table}.dbc`,
    input,
    revision,
    build,
    redistribution: 'local import only, redistribution unverified',
    purpose: Object.hasOwn(excluded, table)
      ? excluded[table]
      : ((layout && purposes[table]) ?? `${table} client table`),
    types: layout?.types ?? []
  }
}

function missingSource(table: string, source: DbcSource): Source {
  return {
    ...source,
    types: [...source.types, ...(dependentTypes[table] ?? [])],
    status: 'missing',
    rows: 0,
    sha256: '',
    reason: `Supply authorized build 12340 English DBC files via --dbc (missing ${source.input}).`
  }
}

export function writeMissingDbcSources(writer: CatalogWriter): void {
  for (const layout of schema.values()) {
    const { table } = layout
    if (!Object.hasOwn(excluded, table)) {
      writer.source(
        missingSource(table, describeSource(table, `${table}.dbc`, '3.3.5a build 12340', layout))
      )
    }
  }
}

export function importDbc(directory: string, writer: CatalogWriter): void {
  const input = openInput(directory)
  const { files } = input

  const writeTable = createTableWriter(writer)
  const orderedKeys = new Set([
    'summonproperties',
    'holidaydescriptions',
    'holidaynames',
    'spell',
    ...files.keys(),
    ...schema.keys()
  ])
  for (const key of orderedKeys) {
    const layout = schema.get(key)
    const filename = files.get(key)
    const table = layout?.table ?? filename?.slice(0, -4) ?? key
    const data = filename === undefined ? undefined : readTable(input, filename, layout)
    const path = data?.file ?? `${input.prefix}${table}.dbc`
    const common = describeSource(table, path, input.revision, layout)
    if (!data) {
      if (!Object.hasOwn(excluded, table)) {
        writer.source(missingSource(table, common))
      }
      continue
    }

    const { sha256, rows } = data
    const reason = Object.hasOwn(excluded, table) ? excluded[table] : undefined
    if (!layout || reason) {
      writer.source({
        ...common,
        sha256,
        status: 'skipped',
        rows,
        reason:
          reason ?? `No verified build 12340 layout in WoWDBDefs revision ${layouts.revision}.`
      })
      continue
    }
    writeTable(data, layout, common.id)
    writer.source({
      ...common,
      types: common.types.filter((type) => type !== 'companion' || files.has('summonproperties')),
      status: 'loaded',
      sha256,
      rows
    })
  }
}
