import { lootPaths } from '../../src/acquisition.ts'
import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync(process.env.WOTLK_DATA_DB ?? 'dist/catalog.sqlite', { readOnly: true })

function plan(label, sql, ...params) {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params)
  console.log(label, ...rows.map(({ detail }) => `\n  ${detail}`))
}

for (const order of ['name_key, type, id', 'c.rowid']) {
  plan(
    `Spell substring "ing" ordered by ${order}`,
    `SELECT name_key, type, id FROM record_name_search(?) AS c
     CROSS JOIN records r ON (r.type,r.id) = (c.record_type,c.record_id)
     WHERE instr(name_key, ?) > 1 AND type = ?
     ORDER BY ${order} LIMIT ?`,
    '"ing"',
    'ing',
    'spell',
    21
  )
}
plan(
  'Linen Cloth loot',
  `${lootPaths('$id')}
   SELECT * FROM owners WHERE (path_key,owner_id,difficulty_id) > ($path,$owner,$difficulty)
   ORDER BY path_key,owner_id,difficulty_id LIMIT $limit`,
  { $id: '2589', $path: '', $owner: 0, $difficulty: 0, $limit: 21 }
)
plan(
  'Typed exact name',
  'SELECT name_key,type,id FROM records WHERE type=? AND name_key=? ORDER BY name_key,type,id LIMIT ?',
  'item',
  'shadowmourne',
  21
)
db.close()
