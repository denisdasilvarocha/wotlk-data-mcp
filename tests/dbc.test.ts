import { importDbc } from '../src/dbc.ts'
import { coverage, detail, relationships, search } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

import type { CatalogWriter } from '../src/catalog-types.ts'

function words(columns: number, entries: Record<number, number>): Buffer {
  const row = Buffer.alloc(columns * 4)
  for (const [index, value] of Object.entries(entries)) {
    row.writeInt32LE(value, Number(index) * 4)
  }
  return row
}

function wdbc(columns: number, width: number, rows: Buffer[], strings = '\0'): Buffer {
  const stringBlock = Buffer.from(strings)
  const header = Buffer.alloc(20)
  header.write('WDBC')
  header.writeUInt32LE(rows.length, 4)
  header.writeUInt32LE(columns, 8)
  header.writeUInt32LE(width, 12)
  header.writeUInt32LE(stringBlock.length, 16)
  return Buffer.concat([header, ...rows, stringBlock])
}

function temporaryCatalog(action: (directory: string, db: DatabaseSync) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'wotlk-dbc-'))
  const db = new DatabaseSync(':memory:')
  try {
    action(directory, db)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

function attemptImport(directory: string, db: DatabaseSync, writer: CatalogWriter): void {
  db.exec('BEGIN')
  try {
    importDbc(directory, writer)
  } finally {
    db.exec('ROLLBACK')
  }
}

test('imports localized headers, packed keys and unresolved item set links', () => {
  temporaryCatalog((directory, db) => {
    writeFileSync(join(directory, 'build.info'), '12340\n')
    const set = words(53, { 0: 99, 1: 1, 18: 812, 19: 813, 35: 14120, 43: 2 })
    writeFileSync(join(directory, 'itemset.DBC'), wdbc(53, 212, [set], '\0Sample Set\0'))
    writeFileSync(join(directory, 'CharBaseInfo.dbc'), wdbc(2, 2, [Buffer.from([1, 8])]))
    const lock = words(33, { 0: 38, 1: 2, 2: 1, 9: 3, 10: 313, 17: 65 })
    writeFileSync(join(directory, 'Lock.dbc'), wdbc(33, 132, [lock]))
    const petitions = [words(3, { 0: 1, 1: 1 }), words(3, { 0: 2, 1: 1 })]
    writeFileSync(
      join(directory, 'PetitionType.dbc'),
      wdbc(3, 12, petitions, '\0Sample Petition\0')
    )
    writeFileSync(join(directory, 'Uncatalogued.dbc'), wdbc(1, 4, [words(1, { 0: 1 })]))

    importDbc(directory, createWriter(db))

    expect(search(db, { types: ['item-set'], query: 'Sample Set' }).records).toMatchObject([
      { type: 'item-set', id: '99', name: 'Sample Set' }
    ])
    const itemSet = detail(db, { type: 'item-set', id: '99', view: 'full' })
    expect(itemSet.source).toMatchObject({
      id: 'dbc:ItemSet.dbc',
      input: 'itemset.DBC',
      build: 12340,
      rows: 1,
      status: 'loaded'
    })
    expect(detail(db, { type: 'char-base-info', id: '1:8', view: 'full' }).record?.detail).toEqual({
      RaceID: 1,
      ClassID: 8
    })
    expect(
      detail(db, { type: 'petition-type', id: '2', view: 'full' }).record?.detail
    ).toMatchObject({
      unverified: { ID: 2 }
    })
    expect(relationships(db, { type: 'item-set', id: '99' }).links).toMatchObject([
      { relation: 'member-item', toType: 'item', toId: '812', targetAvailable: false },
      { relation: 'member-item', toType: 'item', toId: '813', targetAvailable: false },
      { relation: 'bonus-spell', toType: 'spell', toId: '14120', detail: { requiredPieces: 2 } }
    ])
    expect(relationships(db, { type: 'lock', id: '38' }).links).toMatchObject([
      { relation: 'required-skill', toType: 'skill-line', toId: '186', detail: { rank: 65 } },
      { relation: 'key-item', toType: 'item', toId: '313' }
    ])
    let page = coverage(db, { includeSources: true })
    const sources = [...(page.sources ?? [])]
    while (page.nextCursor) {
      page = coverage(db, { includeSources: true, cursor: page.nextCursor })
      sources.push(...(page.sources ?? []))
    }
    expect(sources).toContainEqual(
      expect.objectContaining({
        id: 'dbc:Uncatalogued.dbc',
        status: 'skipped',
        rows: 1,
        reason: expect.stringContaining('No verified build 12340 layout')
      })
    )
  })
})

test('keeps absent DBC dependencies distinct from loaded tables with zero results', () => {
  temporaryCatalog((directory, db) => {
    writeFileSync(join(directory, 'build.info'), '12340')
    writeFileSync(join(directory, 'Spell.dbc'), wdbc(234, 936, []))
    writeFileSync(join(directory, 'Holidays.dbc'), wdbc(55, 220, []))
    importDbc(directory, createWriter(db))

    const spells = search(db, { types: ['spell'], query: 'Absent Spell' })
    expect(spells.records).toEqual([])
    expect(spells.coverage.status).toBe('loaded')
    expect(
      coverage(db, { types: ['achievement', 'companion', 'holiday', 'pet'], coverage: 'full' })
        .domains
    ).toEqual([
      expect.objectContaining({
        type: 'achievement',
        status: 'missing',
        missing: [expect.objectContaining({ id: 'dbc:Achievement.dbc' })]
      }),
      expect.objectContaining({
        type: 'companion',
        status: 'missing',
        missing: [expect.objectContaining({ id: 'dbc:SummonProperties.dbc' })]
      }),
      expect.objectContaining({
        type: 'holiday',
        status: 'partial',
        missing: [
          expect.objectContaining({ id: 'dbc:HolidayDescriptions.dbc' }),
          expect.objectContaining({ id: 'dbc:HolidayNames.dbc' })
        ]
      }),
      expect.objectContaining({
        type: 'pet',
        status: 'partial',
        missing: [expect.objectContaining({ id: 'dbc:SummonProperties.dbc' })]
      })
    ])
  })
})

test('uses the build-12340 manifest and verifies WDBC input checksums', () => {
  temporaryCatalog((directory, db) => {
    const dbcPath = join(directory, 'DBFilesClient')
    mkdirSync(dbcPath)
    const initial = wdbc(2, 2, [Buffer.from([1, 8])])
    const path = join(dbcPath, 'CharBaseInfo.dbc')
    writeFileSync(path, initial)
    const sha256 = createHash('sha256').update(initial).digest('hex')
    const manifest = {
      format: 1,
      client: { build: 12340, locale: 'enGB' },
      files: [{ path: 'DBFilesClient/CharBaseInfo.dbc', sha256 }]
    }
    const manifestPath = join(directory, 'manifest.json')
    writeFileSync(
      manifestPath,
      JSON.stringify({ ...manifest, client: { ...manifest.client, build: 11723 } })
    )
    const writer = createWriter(db)
    expect(() => attemptImport(directory, db, writer)).toThrow('build 12340 enUS/enGB')
    writeFileSync(manifestPath, JSON.stringify(manifest))
    writeFileSync(path, wdbc(2, 2, [Buffer.from([1, 9])]))
    expect(() => attemptImport(directory, db, writer)).toThrow('mismatched manifest SHA-256')
    writeFileSync(path, initial)
    importDbc(directory, writer)
    expect(detail(db, { type: 'char-base-info', id: '1:8', view: 'full' }).source).toMatchObject({
      input: 'DBFilesClient/CharBaseInfo.dbc',
      revision: '3.3.5a build 12340 (enGB)',
      sha256
    })
  })
})

test('rejects damaging WDBC header, width and string inconsistencies', () => {
  temporaryCatalog((directory, db) => {
    const file = join(directory, 'ItemSet.dbc')
    const writer = createWriter(db)
    writeFileSync(file, Buffer.from('WDB2'))
    expect(() => attemptImport(directory, db, writer)).toThrow('build.info')
    writeFileSync(join(directory, 'build.info'), '12340')
    expect(() => attemptImport(directory, db, writer)).toThrow('invalid WDBC signature')
    writeFileSync(file, wdbc(52, 208, []))
    expect(() => attemptImport(directory, db, writer)).toThrow(
      'expected 53 columns and 212 row bytes'
    )
    const row = words(53, { 0: 1, 1: 10 })
    writeFileSync(file, wdbc(53, 212, [row]).subarray(0, -1))
    expect(() => attemptImport(directory, db, writer)).toThrow('sizes do not match the file length')
    writeFileSync(file, wdbc(53, 212, [row]))
    expect(() => attemptImport(directory, db, writer)).toThrow('outside its string block')
  })
})
