export const directFilters = {
  vendor: "from_type = 'npc' AND relation = 'sells'",
  craft: "from_type = 'spell' AND relation = 'creates-item'",
  quest: "from_type = 'quest' AND relation IN ('choice-reward', 'guaranteed-reward')"
}

export const sourceDomains = {
  loot: ['loot-entry', 'loot-table', 'game-object-spawn', 'map-difficulty'],
  vendor: ['npc', 'vendor-stock', 'npc-spawn', 'item-extended-cost'],
  craft: ['spell'],
  quest: ['quest']
}

// Walk toward the owners, keeping each route through a shared reference table.
export function lootPaths(itemIdSql: '$id' | 'r.id'): string {
  return `
  WITH RECURSIVE paths AS (
    SELECT membership.from_id AS table_id, printf('%016x', membership.link_id) AS path_key,
      '|' || hex(membership.from_id) || '|' AS visited_tables,
      coalesce(json_extract(entry.summary, '$.groupId'), 0) AS entry_group, 1 AS leaf
    FROM links AS item INDEXED BY links_to
    CROSS JOIN links AS membership INDEXED BY links_to ON
      membership.to_type = 'loot-entry' AND membership.to_id = item.from_id AND
      membership.from_type = 'loot-table' AND membership.relation = 'loot-entry'
    CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = item.from_id
    WHERE item.to_type = 'item' AND item.to_id = ${itemIdSql} AND item.from_type = 'loot-entry' AND
      item.relation = 'loot-item'

    UNION ALL

    SELECT membership.from_id, paths.path_key || printf('%016x', membership.link_id),
      paths.visited_tables || hex(membership.from_id) || '|', 0, 0
    FROM paths
    CROSS JOIN links AS reference INDEXED BY links_to ON
      reference.to_type = 'loot-table' AND reference.to_id = paths.table_id AND
      reference.from_type = 'loot-entry' AND reference.relation = 'references-loot'
    CROSS JOIN links AS membership INDEXED BY links_to ON
      membership.to_type = 'loot-entry' AND membership.to_id = reference.from_id AND
      membership.from_type = 'loot-table' AND membership.relation = 'loot-entry'
    CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = reference.from_id
    WHERE instr(paths.visited_tables, '|' || hex(membership.from_id) || '|') = 0 AND (
      coalesce(json_extract(entry.summary, '$.groupId'), 0) = 0 OR
      (paths.leaf = 1 AND json_extract(entry.summary, '$.groupId') = paths.entry_group)
    )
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
