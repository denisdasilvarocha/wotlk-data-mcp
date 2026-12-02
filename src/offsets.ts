import { offsetSummary } from './offset-evidence.ts'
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

const catalogFiles = [
  'caches.md',
  'client-db.md',
  'lua.md',
  'movement-world.md',
  'network.md',
  'objects.md',
  'spells.md',
  'system-globals.md',
  'ui-game.md',
  'ui-widgets.md',
  'units-players.md',
  'warden.md'
]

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
  return {
    qualifiedName: `${row.namespace}::${row.name}`,
    name: row.name,
    value: row.value,
    kind: 'address',
    note: row.note
  }
}

function containerField(row: Declaration): StaticValue | undefined {
  if (
    row.section !== 'Object types' ||
    row.namespace !== 'WoWOffsets::Object::CGItem_C' ||
    row.name !== 'GetBag'
  ) {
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

function offsetRecord(
  symbol: StaticValue,
  row: Declaration,
  file: string,
  source: string,
  subsystem: string,
  imageBase: string,
  contextSource: string
): CatalogRecord {
  const summary = offsetSummary(
    {
      qualifiedName: symbol.qualifiedName,
      subsystem,
      value: symbol.value,
      kind: symbol.kind,
      platform: 'Windows x86',
      build: 12340,
      ...(symbol.uncertainty ? { uncertainty: symbol.uncertainty } : {})
    },
    symbol.note
  )
  return {
    type: 'offset',
    id: symbol.qualifiedName,
    name: symbol.name,
    source,
    locator: `${file}:${row.line}`,
    summary,
    detail: {
      section: row.section,
      addressConvention:
        symbol.kind === 'address' ? 'preferred-image VA' : 'object-relative byte displacement',
      ...(symbol.kind === 'address'
        ? { preferredImageBase: imageBase, conventionSource: contextSource }
        : {}),
      ...(symbol.note ? { note: symbol.note } : {}),
      ...(summary.uncertainty ? { uncertainty: summary.uncertainty } : {}),
      ...(summary.availability === 'absent' ? { declaredValue: symbol.value } : {}),
      ...(symbol.observedIn ? { observedIn: symbol.observedIn } : {})
    }
  }
}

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
  const files = new Set(
    readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
  )
  files.delete('windows-x86.md')
  for (const file of catalogFiles) {
    const subsystem = file.slice(0, -3)
    const source = `offsets:${file}`
    const input = join(directory, file)
    if (!files.delete(file)) {
      sources.push({
        id: source,
        revision: 'windows-x86-12340',
        build: 12340,
        input: file,
        sha256: '',
        redistribution: 'local import only',
        purpose: 'Windows x86 client reference.',
        status: 'missing',
        rows: 0,
        reason: `Add ${file} to the local Markdown directory and repeat the import.`,
        types: ['offset']
      })
      continue
    }
    const contents = readFileSync(input)
    const start = records.length
    for (const row of declarations(contents.toString('utf8'))) {
      records.push(
        offsetRecord(address(row), row, file, source, subsystem, imageBase, contextSource)
      )
      const field = containerField(row)
      if (field) {
        records.push(offsetRecord(field, row, file, source, subsystem, imageBase, contextSource))
      }
    }
    if (records.length === start) {
      throw new Error(`${input} has no supported static reference entries.`)
    }
    sources.push({
      id: source,
      ...fileMetadata(input, contents),
      purpose: 'Windows x86 client reference.',
      status: 'loaded',
      rows: records.length - start,
      types: ['offset']
    })
  }
  for (const file of files) {
    if (!/\.md$/i.test(file)) {
      continue
    }
    const input = join(directory, file)
    sources.push({
      id: `offsets:${file}`,
      ...fileMetadata(input, readFileSync(input)),
      purpose: 'Supplementary offset reference.',
      status: 'skipped',
      rows: 0,
      reason: 'Not a supported offset declaration source.',
      types: []
    })
  }

  if (records.length === 0) {
    throw new Error(
      `${directory} must contain at least one supported client offset reference: ${catalogFiles.join(', ')}.`
    )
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
