import { textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { recipeFrom, ref } from './recipe.ts'

import type { Row } from '../query-primitives.ts'
import type { Issue, Recipe } from './recipe.ts'
import type { DatabaseSync } from 'node:sqlite'

export function professionRecipe(
  db: DatabaseSync,
  item: Row,
  choice?: string
): Recipe | Issue | undefined {
  const itemId = textColumn(item, 'id')
  const candidates = statement(
    db,
    `
    WITH recipes AS (
      SELECT DISTINCT l.from_id
      FROM links l
      WHERE l.to_type = 'item' AND l.to_id = ? AND l.from_type = 'spell' AND l.relation = 'creates-item'
        AND EXISTS (SELECT 1 FROM links a JOIN links k ON k.from_type = a.from_type AND k.from_id = a.from_id
          WHERE a.to_type = 'spell' AND a.to_id = l.from_id AND a.from_type = 'skill-line-ability' AND a.relation = 'spell'
            AND k.relation = 'skill-line' AND k.to_type = 'skill-line'
            AND k.to_id IN ('129','164','165','171','185','186','197','202','333','755','773'))
      ORDER BY l.from_id LIMIT 33
    )
    SELECT r.from_id AS id, s.name, s.source, s.locator, s.detail
    FROM recipes r LEFT JOIN records s ON s.type = 'spell' AND s.id = r.from_id
    ORDER BY r.from_id
  `
  ).all(itemId)
  if (candidates.length > 32) {
    return { code: 'recipe-limit', itemId }
  }
  if (!choice && candidates.length === 0) {
    return undefined
  }
  const selected = choice
    ? candidates.find((r) => r.id === choice)
    : candidates.length === 1
      ? candidates[0]
      : undefined
  const missing = choice ? selected : candidates.find((r) => r.name === null)
  if (missing?.name === null) {
    return { code: 'missing-spell-evidence', itemId, spellId: textColumn(missing, 'id') }
  }
  if (!selected) {
    return {
      code: choice ? 'invalid-recipe-choice' : 'alternate-recipes',
      itemId,
      spells: candidates.filter((r) => r.name !== null).map(ref)
    }
  }
  const caster = statement(
    db,
    `
    SELECT from_id FROM links
    WHERE to_type = 'spell' AND to_id = ? AND from_type = 'item' AND relation = 'spell'
      AND json_extract(detail, '$.trigger') IN (0, 5)
      AND json_extract(detail, '$.charges') < 0 ORDER BY from_id LIMIT 1
  `
  ).get(textColumn(selected, 'id'))
  if (caster) {
    return {
      code: 'consumed-cast-item',
      itemId,
      spells: [ref(selected)],
      castItemId: textColumn(caster, 'from_id')
    }
  }
  return recipeFrom(selected, itemId, item.stack)
}
