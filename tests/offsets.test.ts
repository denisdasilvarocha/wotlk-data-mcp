import { importOffsets } from '../src/offsets.ts'
import { writeStarter } from '../src/starter.ts'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vite-plus/test'

import type { CatalogRecord, Source } from '../src/catalog-types.ts'

const directory = fileURLToPath(new URL('../docs/offsets', import.meta.url))

test('the starter includes a cleared and attributable build lookup', () => {
  const records: CatalogRecord[] = []
  const sources: Source[] = []
  writeStarter({
    record: (record) => records.push(record),
    source: (source) => sources.push(source),
    link() {}
  })

  expect(records).toEqual([
    expect.objectContaining({
      type: 'build',
      id: '12340',
      name: 'World of Warcraft 3.3.5a',
      source: 'starter:build',
      locator: expect.stringMatching(/9640af74c40affd56fd46d6815917f96fc5c9540$/)
    })
  ])
  expect(sources).toEqual([
    expect.objectContaining({
      id: 'starter:build',
      redistribution: expect.stringMatching(/^cleared/),
      rows: 1
    })
  ])
})

test('the catalog keeps address and field conventions, uncertainty and duplicate short names', () => {
  const records: CatalogRecord[] = []
  const sources: Source[] = []
  importOffsets(directory, {
    record: (record) => records.push(record),
    source: (source) => sources.push(source),
    link() {}
  })

  expect(records.find((record) => record.name === 'Achievement')).toMatchObject({
    id: 'WoWOffsets::Cache::ClientDbPointer::Achievement',
    source: 'offsets:client-db.md',
    locator: 'client-db.md:73',
    summary: { value: '0x00AD305C', kind: 'address', platform: 'Windows x86', build: 12340 },
    detail: {
      section: 'Table pointers',
      addressConvention: 'preferred-image VA',
      preferredImageBase: '0x00400000',
      conventionSource: 'offsets:windows-x86.md'
    }
  })
  expect(records.find((record) => record.name === 'this+0x760')).toMatchObject({
    id: 'WoWOffsets::Object::CGContainer_C::this+0x760',
    source: 'offsets:objects.md',
    locator: 'objects.md:90',
    summary: { value: '0x760', kind: 'field-offset' },
    detail: {
      section: 'Object types',
      addressConvention: 'object-relative byte displacement',
      uncertainty: 'The catalog does not identify the member at this displacement.',
      observedIn: 'WoWOffsets::Object::CGItem_C::GetBag'
    }
  })
  expect(records.filter((record) => record.name === 'GetRow').map((record) => record.id)).toEqual([
    'WoWOffsets::Cache::ClientDb::GetRow',
    'WoWOffsets::Cache::WowClientDB::GetRow'
  ])
  expect(records.find((record) => record.name === 'SetWidth')).toMatchObject({
    summary: { subsystem: 'ui-widgets' },
    detail: { section: 'Widget functions' }
  })
  expect(records.find((record) => record.name === 'GetQuestStatus')).toMatchObject({
    detail: {
      uncertainty: expect.stringContaining('label unverified')
    }
  })
  expect(records.find((record) => record.name === 'GetCastTime')).toMatchObject({
    summary: { subsystem: 'spells' },
    detail: { section: 'Spell functions', note: expect.stringContaining('SpellCastTimes.dbc') }
  })
  expect(records.find((record) => record.name === 'HookScript')).toMatchObject({
    source: 'offsets:ui-widgets.md'
  })
  expect(records.find((record) => record.name === 'tocfunction')).toMatchObject({
    source: 'offsets:lua.md',
    detail: { uncertainty: expect.stringContaining('Not present in build 12340') }
  })
  expect(records.find((record) => record.name === 'GetObjectPtr')).toMatchObject({
    source: 'offsets:objects.md',
    detail: { section: 'Object manager' }
  })
  expect(
    records.filter((record) => record.name === 'CastSpell').map((record) => record.source)
  ).toEqual(['offsets:spells.md', 'offsets:spells.md'])
  expect(new Set(records.map((record) => record.summary?.subsystem))).toEqual(
    new Set([
      'caches',
      'client-db',
      'lua',
      'movement-world',
      'network',
      'objects',
      'spells',
      'system-globals',
      'ui-game',
      'ui-widgets',
      'units-players',
      'warden'
    ])
  )
  expect(sources).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'offsets:windows-x86.md',
        status: 'loaded',
        rows: 0,
        types: ['offset']
      }),
      expect.objectContaining({ id: 'offsets:objects.md', status: 'loaded' }),
      expect.objectContaining({ id: 'offsets:ui-widgets.md', status: 'loaded' }),
      expect.objectContaining({ id: 'offsets:network.md', status: 'loaded' })
    ])
  )
  expect(sources.filter((source) => source.status !== 'loaded')).toEqual([])
})
