import { detail, relationships } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

test('preserves the original column names and masks on character creation spells', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('playercreateinfo_spell_custom', {
    racemask: 5,
    classmask: 2,
    Spell: 133,
    Note: '  Fireball  '
  })
  const key = { type: 'starting-spell', id: '5:2:133' }
  const locator = 'playercreateinfo_spell_custom[racemask=5,classmask=2,Spell=133]'
  expect(detail(db, key).record).toMatchObject({
    name: 'Fireball',
    source: 'tdb:playercreateinfo_spell_custom',
    locator
  })
  const masks = { locator, raceMask: 5, classMask: 2 }
  expect(relationships(db, key).links).toMatchObject([
    { toType: 'spell', toId: '133', detail: { locator } },
    { toType: 'race', toId: '1', detail: masks },
    { toType: 'race', toId: '3', detail: masks },
    { toType: 'class', toId: '2', detail: masks }
  ])
})

test('rejects missing and null key columns but keeps zero as a valid map ID', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  const missing = 'World table access_requirement has no value in key column difficulty'
  expect(() => write('access_requirement', { mapId: 0 })).toThrow(missing)
  expect(() => write('access_requirement', { mapId: 0, difficulty: null })).toThrow(missing)
  write('access_requirement', { mapId: 0, difficulty: 0 })
  expect(relationships(db, { type: 'map', id: '0' }).links).toMatchObject([
    {
      toType: 'instance-access',
      toId: '0:0',
      detail: { locator: 'access_requirement[mapId=0,difficulty=0]' }
    }
  ])
})
