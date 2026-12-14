import { DatabaseSync } from 'node:sqlite'

const item = { type: 'item', id: '49623' }
const fireball = { types: ['spell'], query: 'Fireball', match: 'exact', filters: { spellRank: 1 } }
const lua = { type: 'lua-function', id: 'GetSpellInfo' }

export const cases = [
  ['item ID', 'record', item],
  ['spell facts', 'record', { type: 'spell', id: '133', view: 'facts' }],
  ['Lua signature', 'record', { ...lua, view: 'facts' }],
  ['exact', 'search', { types: ['item'], query: 'Shadowmourne', match: 'exact' }],
  ['prefix', 'search', { types: ['npc'], query: 'Kendor', match: 'prefix' }],
  ['substring', 'search', { types: ['spell'], query: 'bolt', limit: 20 }],
  ['common substring', 'search', { types: ['spell'], query: 'ing', limit: 20 }],
  ['typo', 'search', { types: ['item'], query: 'Shadowmorne', match: 'exact' }],
  ['all types', 'search', { limit: 20, query: 'Shadowmourne' }],
  [
    'NPC stock',
    'links',
    { limit: 20, type: 'npc', id: '340', relation: 'sells', direction: 'outgoing' }
  ],
  ['cloth links', 'links', { limit: 20, type: 'item', id: '2589', direction: 'incoming' }],
  ['inventory', 'coverage', {}],
  ['cloth loot', 'sources', { limit: 20, id: '2589', method: 'loot' }],
  ['vendor', 'sources', { limit: 20, id: '728', method: 'vendor' }],
  ['bronze', 'materials', { id: '2841', quantity: 15 }],
  ['smelting', 'lessons', { limit: 20, id: '5513', query: 'Smelt' }]
]

const tools = {
  search: 'search',
  record: 'get_record',
  links: 'get_relationships',
  coverage: 'get_coverage',
  sources: 'get_item_sources',
  materials: 'get_crafting_materials',
  lessons: 'get_trainer_spells'
}

export function request(modern, [, op, args]) {
  if (!modern) {
    return { name: tools[op], arguments: args }
  }
  const { view: _view, ...params } = args
  return { name: 'lookup', arguments: { requests: [{ op, ...params }] } }
}

function batch(requests) {
  return [{ name: 'lookup', arguments: { requests } }]
}

export function tasks(modern) {
  const items = ['49623', '2840', '728', '2841', '118'].map((id) => ({ type: 'item', id }))
  return {
    spellAndLua: modern
      ? batch([
          {
            op: 'search',
            ...fireball,
            fields: ['id', 'name', 'rank', 'effects', 'source', 'locator']
          },
          { op: 'record', ...lua }
        ])
      : [
          request(false, ['', 'search', fireball]),
          request(false, cases[1]),
          request(false, cases[2])
        ],
    fiveItems: modern
      ? batch(items.map((entry) => ({ op: 'record', ...entry })))
      : items.map((entry) => request(false, ['', 'record', entry]))
  }
}

export function distinct(path, count) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db
      .prepare(
        "SELECT min(id) AS id, name FROM records WHERE type = 'item' AND length(name) BETWEEN 6 AND 48 GROUP BY name_key ORDER BY name_key LIMIT ?"
      )
      .all(count * 2)
    return rows.map(({ id, name }, i) =>
      i % 2
        ? ['new ID', 'record', { type: 'item', id }]
        : ['new name', 'search', { types: ['item'], query: name, match: 'exact' }]
    )
  } finally {
    db.close()
  }
}
