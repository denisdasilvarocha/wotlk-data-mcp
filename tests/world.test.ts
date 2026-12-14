import { importWorld, parseWorldDump } from '../src/world.ts'
import { temporaryDirectory } from './fixtures/directory.ts'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vite-plus/test'

import type { CatalogWriter } from '../src/catalog-types.ts'
import type { WorldRow } from '../src/world-records.ts'

async function importDump(sql: string, source = vi.fn<CatalogWriter['source']>()): Promise<void> {
  using directory = temporaryDirectory()
  const path = join(directory.path, 'TDB_full_world_335.26091_2026_09_09.sql')
  await writeFile(path, sql)
  await importWorld(path, {
    record: vi.fn<CatalogWriter['record']>(),
    link: vi.fn<CatalogWriter['link']>(),
    source
  })
}

describe('TrinityCore world dump', () => {
  it('preserves positional fields and accounts for skipped and empty tables', async () => {
    const writeRow = vi.fn<(table: string, row: WorldRow) => void>()
    const inventory = await parseWorldDump(
      [
        'CREATE TABLE `item_template` (',
        '  `entry` int NOT NULL,',
        '  `name` varchar(255) NOT NULL,',
        '  `description` text,',
        '  `BuyPrice` bigint NOT NULL,',
        '  PRIMARY KEY (`entry`)',
        ") ENGINE=InnoDB COMMENT='Items';",
        "INSERT INTO `item_template` VALUES (10,'Warden\\'s cape, (blue);','first\\nsecond\\\\last',9007199254740993),(11,'Café',NULL,12);",
        'CREATE TABLE `command` (',
        '  `name` varchar(255) NOT NULL',
        ') ENGINE=InnoDB;',
        "INSERT INTO `command` VALUES ('server status'),('server info');",
        'CREATE TABLE `empty` (',
        '  `id` int NOT NULL',
        ') ENGINE=InnoDB;',
        '-- Final view structure for view `vw_command`'
      ],
      writeRow
    )

    expect(writeRow.mock.calls).toEqual([
      [
        'item_template',
        {
          entry: 10,
          name: "Warden's cape, (blue);",
          description: 'first\nsecond\\last',
          BuyPrice: '9007199254740993'
        }
      ],
      ['item_template', { entry: 11, name: 'Café', description: null, BuyPrice: 12 }]
    ])
    expect(inventory.map(({ name, rows }) => [name, rows])).toEqual([
      ['item_template', 2],
      ['command', 2],
      ['empty', 0],
      ['vw_command', 0]
    ])
  })

  it('rejects a truncated tuple before emitting a row', async () => {
    const writeRow = vi.fn<(table: string, row: WorldRow) => void>()
    await expect(
      parseWorldDump(
        [
          'CREATE TABLE `item_template` (',
          '  `entry` int NOT NULL,',
          '  `name` text',
          ') ENGINE=InnoDB;',
          'INSERT INTO `item_template` VALUES (10);'
        ],
        writeRow
      )
    ).rejects.toThrow('item_template at SQL line 5')
    expect(writeRow).not.toHaveBeenCalled()
  })

  it('requires the checksum of the pinned extracted dump', async () => {
    const source = vi.fn<CatalogWriter['source']>()
    await expect(
      importDump('-- MySQL dump\n-- Dump completed on 2026-09-09\n', source)
    ).rejects.toThrow(/SHA-256.*Extract.*TDB335\.26091/)
    expect(source).not.toHaveBeenCalled()
  })

  it.each([
    { ending: 'LF', extraBytes: 0, error: /SHA-256 does not match/ },
    { ending: 'LF', extraBytes: 1, error: /oversized SQL line/ },
    { ending: 'EOF', extraBytes: 1, error: /oversized SQL line/ }
  ])(
    'checks the SQL byte limit with $extraBytes extra bytes before $ending',
    async ({ ending, extraBytes, error }) => {
      const padding = 'x'.repeat(2 * 1024 * 1024 - 4 + extraBytes)
      const suffix = ending === 'LF' ? '\n' : ''
      await expect(importDump(`\n--${padding}é${suffix}`)).rejects.toThrow(error)
    }
  )
})
