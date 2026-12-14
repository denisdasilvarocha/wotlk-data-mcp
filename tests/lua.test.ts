import { importLua } from '../src/lua.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vite-plus/test'

import type { CatalogLink, CatalogRecord, CatalogWriter, Source } from '../src/catalog-types.ts'

function collect(): {
  writer: CatalogWriter
  records: Map<string, CatalogRecord>
  links: CatalogLink[]
  sources: Source[]
} {
  const records = new Map<string, CatalogRecord>()
  const links: CatalogLink[] = []
  const sources: Source[] = []
  return {
    writer: {
      record(record): void {
        const key = `${record.type}:${record.id}`
        if (records.has(key)) {
          throw new Error(`Duplicate Lua record ${key}`)
        }
        records.set(key, record)
      },
      link(link): void {
        links.push(link)
      },
      source(source): void {
        sources.push(source)
      }
    },
    records,
    links,
    sources
  }
}

test('rejects missing or unpinned Lua files without writing catalog entries', () => {
  const directory = mkdtempSync(join(tmpdir(), 'wotlk-lua-test-'))
  const { writer, records, links, sources } = collect()
  try {
    expect(() => importLua(directory, writer)).toThrow(/Cannot read .*api-functions\.json/)
    writeFileSync(join(directory, 'api-functions.json'), '[]')
    expect(() => importLua(directory, writer)).toThrow(/Invalid SHA-256 .*api-functions\.json/)
    expect(records.size).toBe(0)
    expect(links).toHaveLength(0)
    expect(sources).toHaveLength(0)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

const fixtureDirectory = process.env.WOTLK_LUA_TEST_DIR

test.skipIf(!fixtureDirectory)('imports pinned Lua docs and scoped FrameXML evidence', () => {
  const { writer, records, sources, links } = collect()
  importLua(fixtureDirectory ?? '', writer)
  const counts = {
    'lua-function': 2137,
    'lua-event': 558,
    'lua-widget': 38,
    'lua-method': 3358
  }
  for (const [type, count] of Object.entries(counts)) {
    expect([...records.values()].filter((record) => record.type === type)).toHaveLength(count)
  }
  expect(sources.find((source) => source.id === 'milkyway-lua-functions')).toMatchObject({
    revision: '7d240972523b4a326409d26b86d30c9bd6cd0a7b',
    build: 12340,
    redistribution: 'unverified'
  })
  expect(sources.find((source) => source.id === 'framexml-container-frame')?.types).toEqual([
    'lua-function'
  ])
  expect(sources.find((source) => source.id === 'framexml-unit-frame')?.types).toEqual([
    'lua-event',
    'lua-method'
  ])

  const itemInfo = records.get('lua-function:GetItemInfo')
  expect(itemInfo?.locator).toBe('/761')
  expect(itemInfo?.detail).toMatchObject({
    argumentAlternatives: [['itemID'], ['itemName'], ['itemLink']],
    parameters: [
      { name: 'itemID', type: 'number' },
      { name: 'itemName', type: 'string' },
      { name: 'itemLink', type: 'itemString' }
    ],
    returns: [
      { name: 'name' },
      { name: 'link' },
      { name: 'quality' },
      { name: 'iLevel' },
      { name: 'reqLevel' },
      { name: 'class' },
      { name: 'subclass' },
      { name: 'maxStack' },
      { name: 'equipSlot' },
      { name: 'texture' },
      { name: 'vendorPrice' }
    ],
    evidence: [
      { source: 'milkyway-lua-functions', locator: '/761/signature' },
      { source: 'framexml-container-frame', locator: 'L661', returnPositions: [3] },
      { source: 'framexml-container-frame', locator: 'L686', returnPositions: [1, 3] }
    ]
  })
  expect(records.get('lua-event:UNIT_HEALTH')?.detail).toMatchObject({
    payload: [{ name: 'unitTarget', type: 'string' }],
    evidence: [{ source: 'framexml-unit-frame', locator: 'L211-L215' }]
  })
  expect(records.get('lua-method:StatusBar:SetMinMaxValues')).toMatchObject({
    locator: '/32/methods/6',
    summary: { widget: 'StatusBar', inherited: false },
    detail: {
      parameters: [
        { name: 'minValue', type: 'number' },
        { name: 'maxValue', type: 'number' }
      ],
      declaredOn: ['StatusBar'],
      evidence: [{ source: 'framexml-unit-frame', locator: 'L263-L272' }]
    }
  })
  expect(records.get('lua-method:StatusBar:RegisterEvent')).toMatchObject({
    summary: { widget: 'StatusBar', inherited: true },
    detail: { declaredOn: ['Frame'] }
  })
  expect(links).toContainEqual(
    expect.objectContaining({
      fromId: 'StatusBar:RegisterEvent',
      relation: 'declared-as',
      toId: 'Frame:RegisterEvent'
    })
  )
  expect(records.get('lua-function:BankButtonIDToInvSlotID')?.detail).toMatchObject({
    parameters: [
      { name: 'buttonID', optional: false },
      { name: 'isBag', optional: true }
    ]
  })
  expect(records.get('lua-event:ACHIEVEMENT_EARNED')?.detail).toMatchObject({
    payload: [],
    documentation: { payload: 'unknown' }
  })
  expect(records.get('lua-function:AbandonQuest')?.detail).toMatchObject({
    signature: 'AbandonQuest()',
    parameters: [],
    returns: [],
    documentation: { parameters: 'unknown', returns: 'unknown' }
  })
})
