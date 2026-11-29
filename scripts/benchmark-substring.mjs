import assert from 'node:assert/strict'
import { availableParallelism, loadavg } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

// Compare only the final contains tier. Exact/ID/prefix tiers, payloads and RPC are unchanged.
const path = process.env.WOTLK_DATA_DB
assert(path, 'Set WOTLK_DATA_DB to the catalog to sample')
const db = new DatabaseSync(':memory:')
try {
  const catalog = pathToFileURL(path)
  catalog.searchParams.set('mode', 'ro')
  db.prepare('ATTACH ? AS catalog').run(catalog.href)
  db.exec(`
    ATTACH ':memory:' AS sample;
    ATTACH ':memory:' AS side;
    CREATE TABLE sample.records(name_key TEXT, type TEXT, id TEXT, id_key TEXT);
    INSERT INTO sample.records
      WITH numbered AS (
        SELECT type, id, name_key, row_number() OVER (ORDER BY name_key, type, id) AS n
        FROM catalog.records
      ) SELECT n.name_key, n.type, n.id, r.id_key FROM numbered n
        CROSS JOIN catalog.records r ON (r.type, r.id) = (n.type, n.id) WHERE n.n % 32 = 1;
    CREATE INDEX sample.by_name ON records(name_key, type, id);
    CREATE INDEX sample.by_id ON records(id_key, type, id);
  `)
  const start = performance.now()
  db.exec(`
    CREATE VIRTUAL TABLE side.names USING fts5(name_key, tokenize='trigram', detail=none, columnsize=0);
    INSERT INTO side.names(name_key) SELECT DISTINCT name_key FROM sample.records ORDER BY name_key;
    INSERT INTO side.names(names) VALUES('optimize');
  `)
  const buildMs = performance.now() - start
  const { records, names, types } = db
    .prepare(`SELECT count(*) AS records,
    count(DISTINCT name_key) AS names, count(DISTINCT type) AS types FROM sample.records`)
    .get()
  const sidecarBytes =
    db.prepare('PRAGMA side.page_size').get().page_size *
    db.prepare('PRAGMA side.page_count').get().page_count
  const results = []
  for (const query of [
    'shadowmourne',
    'frostweave',
    'the',
    'al',
    "king's",
    '[test]',
    'not-an-item-12340'
  ]) {
    const pattern = query.replaceAll(/[?*[]/g, '[$&]').replaceAll("'", "['‘’]")
    const apostrophe = query.includes("'")
    const predicate = apostrophe
      ? 'name_key GLOB ? AND name_key NOT GLOB ?'
      : 'instr(name_key, ?) > 1'
    const args = apostrophe ? [`?*${pattern}*`, `${pattern}*`, pattern] : [query, query]
    const base = `SELECT name_key, type, id FROM sample.records WHERE ${predicate} AND
      (type, id) NOT IN (SELECT type, id FROM sample.records WHERE id_key ${apostrophe ? 'GLOB' : '='} ?)`
    const candidate = ' AND name_key IN (SELECT name_key FROM side.names WHERE name_key GLOB ?)'
    const order = ' ORDER BY name_key, type, id LIMIT 21'
    const indexed = query.length >= 3
    const statements = [
      db.prepare(base + order),
      db.prepare(base + (indexed ? candidate : '') + order)
    ]
    const values = [args, indexed ? [...args, `*${pattern}*`] : args]
    const expected = statements[0].all(...args)
    const times = [[], []]
    for (let i = 0; i < 12; i++) {
      for (const side of i % 2 ? [1, 0] : [0, 1]) {
        const begin = performance.now()
        const rows = statements[side].all(...values[side])
        const ms = performance.now() - begin
        assert.deepEqual(rows, expected, query)
        if (i >= 2) {
          times[side].push(ms)
        }
      }
    }
    const [scanMs, candidateMs] = times.map((t) => {
      t.sort((a, b) => a - b)
      return { min: t[0], median: (t[4] + t[5]) / 2, max: t.at(-1) }
    })
    results.push({ query, indexed, rows: expected.length, scanMs, candidateMs })
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        sqlite: db.prepare('SELECT sqlite_version() AS v').get().v,
        cores: availableParallelism(),
        load: loadavg(),
        stride: 32,
        records,
        names,
        types,
        buildMs,
        sidecarBytes,
        samplesPerSide: 10,
        results
      },
      null,
      2
    )
  )
} finally {
  db.close()
}
