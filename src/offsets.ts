import { contextSource, offsetRecords } from './offsets/records.ts'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CatalogRecord, CatalogWriter, Source } from './catalog-types.ts'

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
    for (const record of offsetRecords(file, source, contents, imageBase)) {
      records.push(record)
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
