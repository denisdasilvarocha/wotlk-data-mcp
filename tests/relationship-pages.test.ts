import { relationships } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

test('merges both directions in link order with self-links counted once', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const edge = { fromType: 'map', toType: 'map', relation: 'adjacent', source: 'fixture' }
  writer.link({ ...edge, fromId: '2', toId: '1' })
  writer.link({ ...edge, fromId: '1', toId: '3', relation: 'other' })
  writer.link({ ...edge, fromId: '1', toId: '1' })
  writer.link({ ...edge, fromId: '1', toId: '4' })
  writer.link({ ...edge, fromId: '5', toId: '1' })

  const args = { type: 'map', id: '1', relation: 'adjacent', limit: 2 }
  const first = relationships(db, args)
  const last = relationships(db, { ...args, cursor: first.nextCursor })
  expect(first.links).toMatchObject([
    { direction: 'incoming', fromId: '2' },
    { direction: 'outgoing', toId: '1' }
  ])
  expect(last.links).toMatchObject([
    { direction: 'outgoing', toId: '4' },
    { direction: 'incoming', fromId: '5' }
  ])
  expect(last.nextCursor).toBeUndefined()
  expect(() =>
    relationships(db, { ...args, direction: 'outgoing', cursor: first.nextCursor })
  ).toThrow(/invalid cursor/i)
})

test('keeps inherited sales between a direct sale and a later outgoing link', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const seller = { fromType: 'npc', source: 'fixture' }
  writer.record({ type: 'npc', id: '2', name: 'Vendor', source: 'fixture', locator: '2' })
  writer.record({ type: 'spell', id: '9', name: 'Heal', source: 'fixture', locator: '9' })
  writer.link({ ...seller, fromId: '1', relation: 'sells', toType: 'item', toId: '7' })
  writer.link({ ...seller, fromId: '2', relation: 'shares-stock-with', toType: 'npc', toId: '1' })
  writer.link({
    fromType: 'item',
    fromId: '7',
    relation: 'use',
    toType: 'spell',
    toId: '9',
    source: 'fixture'
  })

  const args = { type: 'item', id: '7', limit: 1 }
  const direct = relationships(db, args)
  const inherited = relationships(db, { ...args, cursor: direct.nextCursor })
  const outgoing = relationships(db, { ...args, cursor: inherited.nextCursor })
  expect(direct.links).toMatchObject([{ direction: 'incoming', fromId: '1', record: null }])
  expect(inherited.links).toMatchObject([
    { direction: 'incoming', fromId: '2', record: { name: 'Vendor' } }
  ])
  expect(outgoing.links).toMatchObject([
    { direction: 'outgoing', toId: '9', record: { name: 'Heal' } }
  ])
  expect(outgoing.nextCursor).toBeUndefined()
})
