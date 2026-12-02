import layouts from './dbc-layouts.json' with { type: 'json' }
import { writeDbcLinks } from './dbc-links.ts'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CatalogWriter, Source } from './catalog-types.ts'
import type { DbcFields } from './dbc-links.ts'

const build = 12340
const headerBytes = 20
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

const naturalKeys: Record<string, string[]> = {
  AttackAnimTypes: ['AnimID'],
  CharBaseInfo: ['RaceID', 'ClassID'],
  ItemClass: ['ClassID'],
  ItemSubClass: ['ClassID', 'SubClassID'],
  TerrainType: ['TerrainID']
}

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

const customLinks: Record<string, string[]> = {
  ItemSet: ['ItemID', 'SetSpellID', 'RequiredSkill'],
  Spell: ['Reagent', 'EffectTriggerSpell'],
  SkillLineAbility: ['SkillLine', 'Spell'],
  ItemExtendedCost: ['ItemID'],
  FactionTemplate: ['FactionGroup'],
  LFGDungeons: ['Faction'],
  SpellItemEnchantment: ['EffectArg']
}

const dependentTypes: Record<string, string[]> = {
  HolidayDescriptions: ['holiday'],
  HolidayNames: ['holiday'],
  SummonProperties: ['companion', 'pet']
}

const worldTargets: Record<string, string> = {
  Creature: 'npc',
  GameObject: 'game-object',
  GameObjects: 'game-object',
  Item: 'item',
  Quest: 'quest'
}

interface DbcField {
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

interface Layout {
  table: string
  type: string
  fields: DbcField[]
  keys: string[]
  columns: number
  width: number
  types: string[]
}

interface Input {
  directory: string
  revision: string
  prefix: string
  checksums?: Map<string, string>
}

interface FileRows {
  rows: number
  width: number
  strings: Buffer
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

const schema = new Map(
  Object.entries(layouts.tables).map(([table, columns]) => [
    table.toLowerCase(),
    compileLayout(table, columns)
  ])
)

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function verifyManifest(root: string): Input {
  const manifestPath = join(root, 'manifest.json')
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (
    !isObject(manifest) ||
    manifest.format !== 1 ||
    !isObject(manifest.client) ||
    manifest.client.build !== build ||
    !['enUS', 'enGB'].includes(String(manifest.client.locale)) ||
    !Array.isArray(manifest.files)
  ) {
    throw new Error(`${manifestPath}: expected a format 1 build 12340 enUS/enGB client manifest`)
  }

  const checksums = new Map<string, string>()
  for (const entry of manifest.files) {
    if (!isObject(entry) || typeof entry.path !== 'string') {
      throw new Error(`${manifestPath}: a file entry has no path`)
    }
    if (!/^DBFilesClient\/[^/\\]+\.dbc$/i.test(entry.path)) {
      continue
    }
    const path = entry.path.toLowerCase()
    if (
      typeof entry.sha256 !== 'string' ||
      !/^[a-f\d]{64}$/i.test(entry.sha256) ||
      checksums.has(path)
    ) {
      throw new Error(`${manifestPath}: invalid or duplicate checksum for ${entry.path}`)
    }
    checksums.set(path, entry.sha256.toLowerCase())
  }

  if (checksums.size === 0) {
    throw new Error(`${manifestPath}: add a checksum entry for each DBC in DBFilesClient/`)
  }

  return {
    directory: join(root, 'DBFilesClient'),
    revision: `3.3.5a build ${build} (${String(manifest.client.locale)})`,
    prefix: 'DBFilesClient/',
    checksums
  }
}

function openInput(directory: string): Input {
  if (existsSync(join(directory, 'manifest.json'))) {
    return verifyManifest(directory)
  }
  const buildPath = join(directory, 'build.info')
  if (!existsSync(buildPath) || readFileSync(buildPath, 'utf8').trim() !== String(build)) {
    throw new Error(
      `${directory}: supply an enUS/enGB build 12340 extraction with manifest.json and DBFilesClient/, or place build.info containing 12340 alongside the extracted English DBC files`
    )
  }
  return { directory, revision: `3.3.5a build ${build} (English, user-attested)`, prefix: '' }
}

function invalidFile(file: string, reason: string): Error {
  return new Error(`${file}: ${reason}. Re-extract the original build 12340 English client data.`)
}

function readHeader(data: Buffer, file: string, layout: Layout | undefined): FileRows {
  if (data.length < headerBytes || data.toString('latin1', 0, 4) !== 'WDBC') {
    throw invalidFile(file, 'invalid WDBC signature or incomplete header')
  }
  const rows = data.readUInt32LE(4)
  const columns = data.readUInt32LE(8)
  const width = data.readUInt32LE(12)
  const stringBytes = data.readUInt32LE(16)
  if (layout && (width !== layout.width || columns !== layout.columns)) {
    throw invalidFile(
      file,
      `layout declares ${columns} columns and ${width} row bytes, expected ${layout.columns} columns and ${layout.width} row bytes`
    )
  }
  const stringStart = headerBytes + rows * width
  if (
    columns === 0 ||
    width === 0 ||
    stringBytes === 0 ||
    stringStart + stringBytes !== data.length
  ) {
    throw invalidFile(file, 'record and string block sizes do not match the file length')
  }
  const strings = data.subarray(stringStart)
  if (strings[0] !== 0 || strings.at(-1) !== 0) {
    throw invalidFile(file, 'expected a null-delimited WDBC string block')
  }
  return { rows, width, strings }
}

function readText(
  offset: number,
  strings: Buffer,
  cache: Map<number, string>,
  decoder: TextDecoder,
  context: string
): string {
  const cached = cache.get(offset)
  if (cached !== undefined) {
    return cached
  }
  if (offset >= strings.length) {
    throw invalidFile(context, `string offset ${offset} is outside its string block`)
  }
  const end = strings.indexOf(0, offset)
  if (end < 0) {
    throw invalidFile(context, `unterminated string at offset ${offset}`)
  }
  let value: string
  try {
    value = decoder.decode(strings.subarray(offset, end))
  } catch {
    throw invalidFile(context, `string at offset ${offset} is not valid UTF-8`)
  }
  cache.set(offset, value)
  return value
}

function readField(
  bytes: Buffer,
  offset: number,
  field: DbcField,
  strings: Buffer,
  cache: Map<number, string>,
  decoder: TextDecoder,
  context: string
): string | number {
  switch (field.code) {
    case 'u8':
      return bytes.readUInt8(offset)
    case 'i8':
      return bytes.readInt8(offset)
    case 'u32':
      return bytes.readUInt32LE(offset)
    case 'i32':
      return bytes.readInt32LE(offset)
    case 'f32': {
      const value = bytes.readFloatLE(offset)
      if (!Number.isFinite(value)) {
        throw invalidFile(context, `nonfinite value in ${field.name}`)
      }
      return value
    }
    case 'l':
    case 's': {
      for (let index = 1; index < field.columns - 1; index += 1) {
        if (bytes.readUInt32LE(offset + 4 * index) >= strings.length) {
          throw invalidFile(context, `localized ${field.name} offset is outside its string block`)
        }
      }
      return readText(bytes.readUInt32LE(offset), strings, cache, decoder, context)
    }
    default:
      throw new Error(`Unsupported pinned DBC field format ${field.code}`)
  }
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

function writeReferences(
  layout: Layout,
  fields: DbcFields,
  id: string,
  source: string,
  writer: CatalogWriter
): void {
  for (const field of layout.fields) {
    if (!field.target || !field.targetKey || customLinks[layout.table]?.includes(field.name)) {
      continue
    }
    const toType = targetType(field.target, field.targetKey)
    if (toType === undefined) {
      continue
    }
    const fieldValue = fields[field.name]
    const isArray = Array.isArray(fieldValue)
    const allowsZero =
      (toType === 'map' && zeroMapReferences.has(field.name)) ||
      (field.target === 'ItemClass' && field.targetKey === 'ClassID')
    const count = isArray ? fieldValue.length : 1
    for (let index = 0; index < count; index += 1) {
      const value = isArray ? fieldValue[index] : fieldValue
      if (typeof value === 'number' && (value > 0 || (allowsZero && value === 0))) {
        writer.link({
          fromType: layout.type,
          fromId: id,
          relation: kebabCase(field.name),
          toType,
          toId: String(value),
          source,
          detail: isArray ? { slot: index + 1 } : undefined
        })
      }
    }
  }
}

function readRows(
  data: Buffer,
  file: string,
  layout: Layout,
  header: FileRows,
  source: string,
  writer: CatalogWriter,
  names: Map<string, Map<number, string>>,
  summonProperties: Map<number, DbcFields>
): void {
  const cache = new Map<number, string>()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const ids = new Set<string>()
  const { rows, strings, width } = header
  const tableNames = names.get(layout.table)
  for (let row = 0; row < rows; row += 1) {
    const start = headerBytes + row * width
    const locator = `${file}#row=${row + 1}`
    const fields: DbcFields = {}
    const unverified: DbcFields = {}
    for (const field of layout.fields) {
      const offset = start + field.offset
      const destination = field.uncertain ? unverified : fields
      if (field.count === 1) {
        destination[field.name] = readField(data, offset, field, strings, cache, decoder, locator)
      } else {
        const values = []
        for (let index = 0; index < field.count; index += 1) {
          values.push(
            readField(data, offset + index * field.stride, field, strings, cache, decoder, locator)
          )
        }
        destination[field.name] = values
      }
    }

    const id =
      layout.keys.length === 0
        ? String(row)
        : layout.keys.map((key) => fields[key] ?? unverified[key]).join(':')
    if (ids.has(id)) {
      throw invalidFile(locator, `duplicate source key ${id}`)
    }
    ids.add(id)

    const relatedName = namesFromRelated(layout.table, fields, names)
    const fieldName = selectName(
      fields,
      nameFields[layout.table] ?? ['Name_lang', 'Name', 'DisplayName_lang', 'Title_lang']
    )
    const name = (relatedName ?? fieldName).trim() || `${layout.table} #${id}`
    tableNames?.set(Number(id), layout.table === 'HolidayDescriptions' ? fieldName.trim() : name)
    if (layout.table === 'SummonProperties') {
      summonProperties.set(Number(id), fields)
    }
    const details: Record<string, unknown> = { ...fields }
    if (Object.keys(unverified).length > 0) {
      details.unverified = unverified
    }
    if (layout.table === 'Holidays') {
      const description = names.get('HolidayDescriptions')?.get(Number(fields.HolidayDescriptionID))
      if (description) {
        details.Description_lang = description
      }
    }
    writer.record({
      type: layout.type,
      id,
      name,
      source,
      locator,
      summary: Object.fromEntries(
        (summaryFields[layout.table] ?? []).map((key) => [key, fields[key]])
      ),
      detail: details
    })
    writeReferences(layout, fields, id, source, writer)
    writeDbcLinks(layout.table, id, fields, source, writer, summonProperties)
  }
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

function missingSource(source: DbcSource): Source {
  const table = source.id.slice(4, -4)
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
        missingSource(describeSource(table, `${table}.dbc`, '3.3.5a build 12340', layout))
      )
    }
  }
}

export function importDbc(directory: string, writer: CatalogWriter): void {
  const input = openInput(directory)
  const files = new Map<string, string>()
  for (const filename of readdirSync(input.directory).toSorted()) {
    if (!filename.toLowerCase().endsWith('.dbc')) {
      continue
    }
    const key = filename.slice(0, -4).toLowerCase()
    if (files.has(key)) {
      throw invalidFile(filename, 'duplicate case-insensitive DBC filename')
    }
    files.set(key, filename)
  }
  if (files.size === 0) {
    throw new Error(`${input.directory}: no extracted .dbc files found`)
  }
  const { checksums } = input
  if (checksums && checksums.size !== files.size) {
    throw new Error(`${input.directory}: the number of DBC files differs from manifest.json`)
  }

  const summonProperties = new Map<number, DbcFields>()
  const names = new Map([
    ['HolidayDescriptions', new Map<number, string>()],
    ['HolidayNames', new Map<number, string>()],
    ['Spell', new Map<number, string>()]
  ])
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
    const defaultFilename = `${table}.dbc`
    const path = `${input.prefix}${filename ?? defaultFilename}`
    const common = describeSource(table, path, input.revision, layout)
    if (filename === undefined) {
      if (!Object.hasOwn(excluded, table)) {
        writer.source(missingSource(common))
      }
      continue
    }

    const data = readFileSync(join(input.directory, filename))
    const sha256 = createHash('sha256').update(data).digest('hex')
    if (checksums && checksums.get(path.toLowerCase()) !== sha256) {
      throw invalidFile(path, 'missing or mismatched manifest SHA-256')
    }
    const header = readHeader(data, path, layout)
    const reason = Object.hasOwn(excluded, table) ? excluded[table] : undefined
    if (!layout || reason) {
      writer.source({
        ...common,
        sha256,
        status: 'skipped',
        rows: header.rows,
        reason:
          reason ?? `No verified build 12340 layout in WoWDBDefs revision ${layouts.revision}.`
      })
      continue
    }
    readRows(data, path, layout, header, common.id, writer, names, summonProperties)
    writer.source({
      ...common,
      types: common.types.filter((type) => type !== 'companion' || files.has('summonproperties')),
      status: 'loaded',
      sha256,
      rows: header.rows
    })
  }
}
