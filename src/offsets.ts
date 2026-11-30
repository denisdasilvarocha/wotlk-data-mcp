import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CatalogRecord, CatalogWriter, Source } from './catalog-types.ts'

interface Declaration {
  namespace: string
  name: string
  value: string
  note?: string
  section: string
  line: number
}

interface StaticValue {
  qualifiedName: string
  name: string
  value: string
  kind: 'address' | 'field-offset'
  note?: string
  uncertainty?: string
  observedIn?: string
}

const dbReaders = new Set([
  'WoWOffsets::Cache::ClientDb::GetRow',
  'WoWOffsets::Cache::WowClientDB::GetRow'
])
const widgetNamespaces = new Set([
  'WoWOffsets::UI::Font',
  'WoWOffsets::UI::LuaTextureMethods',
  'WoWOffsets::UI::LuaFontStringMethods',
  'WoWOffsets::UI::LuaButtonMethods'
])
const frameAppearance = new Set([
  'SetPoint',
  'SetWidth',
  'SetHeight',
  'SetSize',
  'SetAlpha_0',
  'SetID',
  'SetScale',
  'SetFrameStrata',
  'SetFrameLevel',
  'SetHitRectInsets',
  'SetClampRectInsets',
  'SetMinResize',
  'SetMaxResize',
  'SetBackdrop'
])
const spellReaders = new Set([
  'GetSpellIdForDifficulty',
  'GetSpellVisualRow',
  'GetSpellIdByName',
  'GetSpellManaCostByID'
])

function declarations(markdown: string): Declaration[] {
  const rows: Declaration[] = []
  const namespace: string[] = []
  let section = ''
  let inCode = false
  for (const [index, raw] of markdown.split('\n').entries()) {
    const line = raw.trim()
    if (line === '```cpp' || (inCode && line === '```')) {
      inCode = !inCode
      namespace.length = 0
    } else if (!inCode && line.startsWith('## ')) {
      section = line.slice(3)
    } else if (inCode) {
      const opening = /^namespace (\w+) \{$/.exec(line)
      const field = /^constexpr uint32_t (\w+) = (0[xX][\da-fA-F]+|\d+);(?:\s*\/\/\s*(.+))?$/.exec(
        line
      )
      if (opening) {
        namespace.push(opening[1])
      } else if (line.startsWith('}')) {
        namespace.pop()
      } else if (field) {
        rows.push({
          namespace: namespace.join('::'),
          name: field[1],
          value: field[2],
          note: field[3],
          section,
          line: index + 1
        })
      }
    }
  }
  return rows
}

function address(row: Declaration): StaticValue {
  const uncertainty = /\*\*(?:uncertain|label unverified)\*\*[^\n]+/i.exec(row.note ?? '')?.[0]
  return {
    qualifiedName: `${row.namespace}::${row.name}`,
    name: row.name,
    value: row.value,
    kind: 'address',
    note: row.note,
    uncertainty
  }
}

function clientDatabaseValue(row: Declaration): StaticValue | undefined {
  const qualifiedName = `${row.namespace}::${row.name}`
  const table =
    row.namespace === 'WoWOffsets::Cache::ClientDbPointer' && row.section === 'Table pointers'
  const reader =
    row.section === 'Database access and record helpers' && dbReaders.has(qualifiedName)
  return table || reader ? address(row) : undefined
}

function widgetValue(row: Declaration): StaticValue | undefined {
  const appearance =
    row.namespace === 'WoWOffsets::UI::LuaFrameMethods' && frameAppearance.has(row.name)
  return row.section === 'Widget functions' && (appearance || widgetNamespaces.has(row.namespace))
    ? address(row)
    : undefined
}

function spellValue(row: Declaration): StaticValue | undefined {
  const metadata = row.namespace === 'WoWOffsets::Spell::Spell' && spellReaders.has(row.name)
  return row.section === 'Spell functions' &&
    (metadata || row.namespace === 'WoWOffsets::Spell::SpellRec')
    ? address(row)
    : undefined
}

function objectValue(row: Declaration): StaticValue | undefined {
  if (row.section !== 'Object types') {
    return undefined
  }
  if (
    row.namespace === 'WoWOffsets::Object::CGObject_C' &&
    row.name === 'GetQuestStatus' &&
    row.note?.includes('**label unverified**: body rebuilds the selection-circle model')
  ) {
    return address(row)
  }
  if (row.namespace !== 'WoWOffsets::Object::CGItem_C' || row.name !== 'GetBag') {
    return undefined
  }
  const observation =
    /\*\*CGContainer_C\*\* member \([^)]*returns `this\+(0[xX][\da-fA-F]+)`\)/.exec(row.note ?? '')
  if (!observation) {
    return undefined
  }
  const [, value] = observation
  const name = `this+${value}`
  return {
    qualifiedName: `WoWOffsets::Object::CGContainer_C::${name}`,
    name,
    value,
    kind: 'field-offset',
    note: `The catalog records a CGContainer_C member returning ${name}.`,
    uncertainty: 'The catalog does not identify the member at this displacement.',
    observedIn: `${row.namespace}::${row.name}`
  }
}

const catalogs = new Map([
  [
    'client-db.md',
    {
      select: clientDatabaseValue,
      omissions: 'Database access and record helpers is limited to documented GetRow lookups.'
    }
  ],
  [
    'objects.md',
    {
      select: objectValue,
      omissions:
        'Object manager is outside this reference. Object types is limited to container layout and selection-circle appearance.'
    }
  ],
  [
    'spells.md',
    {
      select: spellValue,
      omissions: 'Spell functions is limited to spell record and metadata lookups.'
    }
  ],
  [
    'ui-widgets.md',
    {
      select: widgetValue,
      omissions: 'Widget functions is limited to fonts and widget appearance methods.'
    }
  ]
])

function fileMetadata(
  input: string,
  contents: Buffer
): Pick<Source, 'input' | 'revision' | 'build' | 'sha256' | 'redistribution'> {
  return {
    input,
    revision: 'windows-x86-12340',
    build: 12340,
    sha256: createHash('sha256').update(contents).digest('hex'),
    redistribution: 'unverified; local import only'
  }
}

export function importOffsets(directory: string, writer: CatalogWriter): void {
  const contextFile = join(directory, 'windows-x86.md')
  const context = readFileSync(contextFile)
  const platform = context
    .toString('utf8')
    .replaceAll('\r\n', '\n')
    .replaceAll(/[ \t]+\|/g, ' |')
  const imageBase = /^\| Preferred image base \| `(0[xX][\da-fA-F]+)` \|$/m.exec(platform)?.[1]
  if (
    !platform.includes('| Client | WoW 3.3.5a, build 12340 |') ||
    !platform.includes('| Architecture | x86, 32-bit pointers |') ||
    !platform.includes('| Binary | Windows `Wow.exe` |') ||
    !platform.includes('| Address representation | Preferred-image virtual addresses (VAs) |') ||
    !imageBase
  ) {
    throw new Error(
      `${contextFile} must identify the Windows x86 build 12340 preferred-image address convention.`
    )
  }

  const contextSource = 'offsets:windows-x86.md'
  const records: CatalogRecord[] = []
  const sources: Source[] = [
    {
      id: contextSource,
      ...fileMetadata(contextFile, context),
      purpose: 'Platform and preferred-image address convention.',
      status: 'loaded',
      rows: 0,
      types: ['offset']
    }
  ]
  const files = readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'windows-x86.md'
    )
    .map((entry) => entry.name)
    .toSorted()
  for (const file of files) {
    const subsystem = file.slice(0, -3)
    const source = `offsets:${file}`
    const input = join(directory, file)
    const contents = readFileSync(input)
    const metadata = fileMetadata(input, contents)
    const catalog = catalogs.get(file)
    if (!catalog) {
      sources.push({
        id: source,
        ...metadata,
        purpose: 'Local Markdown catalog inventory.',
        status: 'skipped',
        reason: 'Outside the static game data and layout reference scope.',
        rows: 0,
        types: []
      })
      continue
    }
    const start = records.length
    for (const row of declarations(contents.toString('utf8'))) {
      const symbol = catalog.select(row)
      if (!symbol) {
        continue
      }
      records.push({
        type: 'offset',
        id: symbol.qualifiedName,
        name: symbol.name,
        source,
        locator: `${file}:${row.line}`,
        summary: {
          qualifiedName: symbol.qualifiedName,
          subsystem,
          value: symbol.value,
          kind: symbol.kind,
          platform: 'Windows x86',
          build: 12340
        },
        detail: {
          section: row.section,
          addressConvention:
            symbol.kind === 'address' ? 'preferred-image VA' : 'object-relative byte displacement',
          ...(symbol.kind === 'address'
            ? { preferredImageBase: imageBase, conventionSource: contextSource }
            : {}),
          ...(symbol.note ? { note: symbol.note } : {}),
          ...(symbol.uncertainty ? { uncertainty: symbol.uncertainty } : {}),
          ...(symbol.observedIn ? { observedIn: symbol.observedIn } : {})
        }
      })
    }
    if (records.length === start) {
      throw new Error(`${input} has no supported static reference entries.`)
    }
    sources.push(
      {
        id: source,
        ...metadata,
        purpose: 'Documented static game data and layout reference.',
        status: 'loaded',
        rows: records.length - start,
        types: ['offset']
      },
      {
        id: `${source}#omitted`,
        ...metadata,
        purpose: 'Scope of the local Markdown import.',
        status: 'skipped',
        reason: catalog.omissions,
        rows: 0,
        types: ['offset']
      }
    )
  }

  if (records.length === 0) {
    throw new Error(
      `${directory} must contain at least one supported Markdown catalog: ${[...catalogs.keys()].join(', ')}.`
    )
  }
  for (const file of catalogs.keys()) {
    if (!files.includes(file)) {
      sources.push({
        id: `offsets:${file}`,
        input: file,
        revision: 'windows-x86-12340',
        build: 12340,
        sha256: '',
        redistribution: 'local import only',
        purpose: 'Documented static game data and layout reference.',
        status: 'missing',
        reason: `Add ${file} to the local Markdown directory and repeat the import.`,
        rows: 0,
        types: ['offset']
      })
    }
  }
  const ids = new Set<string>()
  for (const record of records) {
    if (ids.has(record.id)) {
      throw new Error(`Duplicate static reference ${record.id} in ${record.locator}.`)
    }
    ids.add(record.id)
  }
  for (const source of sources) {
    writer.source(source)
  }
  for (const record of records) {
    writer.record(record)
  }
}
