import { cursorId, decodeCursor } from '../query-primitives.ts'
import { statement } from '../statements.ts'

import type { Row } from '../query-primitives.ts'
import type { DatabaseSync } from 'node:sqlite'

function lootRoots(itemIdSql: '$id' | 'r.id', paged: boolean): string {
  const memberships = `
    FROM links AS item INDEXED BY links_to
    CROSS JOIN links AS membership INDEXED BY links_to ON
      membership.to_type = 'loot-entry' AND membership.to_id = item.from_id AND
      membership.from_type = 'loot-table' AND membership.relation = 'loot-entry'`
  const condition = `WHERE item.to_type = 'item' AND item.to_id = ${itemIdSql} AND item.from_type = 'loot-entry' AND
      item.relation = 'loot-item'`
  if (!paged) {
    return `paths AS (
    SELECT membership.from_id AS table_id, printf('%016x', membership.link_id) AS path_key,
      '|' || hex(membership.from_id) || '|' AS visited_tables,
      coalesce(json_extract(entry.summary, '$.groupId'), 0) AS entry_group, 1 AS leaf${memberships}
    CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = item.from_id
    ${condition}`
  }
  return `roots AS (
    SELECT membership.from_id AS table_id, printf('%016x', membership.link_id) AS path_key,
      item.from_id AS entry_id${memberships}
    ${condition} AND ($path = '' OR printf('%016x', membership.link_id) >= substr($path, 1, 16))
    ORDER BY path_key LIMIT $walk
  ), paths AS (
    SELECT roots.table_id, roots.path_key, '|' || hex(roots.table_id) || '|' AS visited_tables,
      coalesce(json_extract(entry.summary, '$.groupId'), 0) AS entry_group, 1 AS leaf
    FROM roots CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = roots.entry_id`
}

export function lootPaths(itemIdSql: '$id' | 'r.id', paged = false): string {
  const child = "paths.path_key || printf('%016x', membership.link_id)"
  const afterCursor = paged
    ? ` AND ($path = '' OR ${child} >= substr($path, 1, length(paths.path_key) + 16))`
    : ''
  return `
  WITH RECURSIVE ${lootRoots(itemIdSql, paged)}

    UNION ALL

    SELECT membership.from_id, ${child},
      paths.visited_tables || hex(membership.from_id) || '|', 0, 0
    FROM paths
    CROSS JOIN links AS reference INDEXED BY links_to ON
      reference.to_type = 'loot-table' AND reference.to_id = paths.table_id AND
      reference.from_type = 'loot-entry' AND reference.relation = 'references-loot'
    CROSS JOIN links AS membership INDEXED BY links_to ON
      membership.to_type = 'loot-entry' AND membership.to_id = reference.from_id AND
      membership.from_type = 'loot-table' AND membership.relation = 'loot-entry'${afterCursor}
    CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = reference.from_id
    WHERE instr(paths.visited_tables, '|' || hex(membership.from_id) || '|') = 0 AND (
      coalesce(json_extract(entry.summary, '$.groupId'), 0) = 0 OR
      (paths.leaf = 1 AND json_extract(entry.summary, '$.groupId') = paths.entry_group)
    )${paged ? ' ORDER BY path_key LIMIT $walk' : ''}
  ), owners AS (
    SELECT paths.path_key, paths.table_id, owner.link_id AS owner_id,
      coalesce(difficulty.link_id, 0) AS difficulty_id
    FROM paths
    CROSS JOIN links AS owner INDEXED BY links_to ON
      owner.to_type = 'loot-table' AND owner.to_id = paths.table_id AND (
        (owner.relation = 'loot' AND owner.from_type IN ('npc', 'game-object', 'item', 'spell', 'mail-template')) OR
        (owner.from_type = 'npc' AND owner.relation IN ('pickpocket-loot', 'skinning-loot')) OR
        (owner.from_type = 'area' AND owner.relation = 'fishing-loot') OR
        (owner.from_type = 'item' AND owner.relation IN ('disenchants-into', 'milling-loot', 'prospecting-loot'))
      )
    LEFT JOIN links AS difficulty INDEXED BY links_to ON owner.from_type = 'npc' AND
      difficulty.to_type = 'npc' AND difficulty.to_id = owner.from_id AND
      difficulty.from_type = 'npc' AND difficulty.relation = 'difficulty-variant'
  )
  `
}

export const lootPage = `${lootPaths('$id', true)}
  SELECT * FROM owners WHERE (path_key, owner_id, difficulty_id) >= ($path, $owner, $difficulty)
  UNION ALL SELECT max(path_key), NULL, NULL, NULL FROM roots HAVING count(*) = $walk
  UNION ALL SELECT max(path_key), NULL, NULL, NULL FROM paths HAVING count(*) = $walk
  ORDER BY path_key, owner_id, difficulty_id LIMIT $limit
`

export function lootRows(
  db: DatabaseSync,
  id: string,
  scope: string,
  cursor: string | undefined,
  take: number
): Row[] {
  const [path, owner, difficulty] =
    cursor === undefined ? ['', '0', '0'] : decodeCursor(cursor, scope, 3)
  if (cursor !== undefined && !/^(?:[0-9a-f]{16})+$/.test(path)) {
    throw new Error('Invalid cursor position')
  }
  const position = {
    $id: id,
    $path: path,
    $owner: cursorId(owner),
    $difficulty: cursorId(difficulty),
    $limit: take + (cursor === undefined ? 0 : 1)
  }
  const query = statement(db, lootPage)
  let rows = query.all({ ...position, $walk: 2 * position.$limit })
  if (rows.some((row) => row.owner_id === null)) {
    rows = query.all({ ...position, $walk: -1 })
  }
  if (cursor !== undefined) {
    const anchor = rows.shift()
    if (
      anchor?.path_key !== path ||
      anchor.owner_id !== position.$owner ||
      anchor.difficulty_id !== position.$difficulty
    ) {
      throw new Error('Invalid cursor for this catalog')
    }
  }
  return rows
}
