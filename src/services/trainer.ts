import {
  cursorId,
  cursorScope,
  decodeCursor,
  encodeCursor,
  pageSize,
  parseObject,
  stringArg,
  textColumn
} from '../query-primitives.ts'
import { coverage } from '../query.ts'
import { statement } from '../statements.ts'
import { entity, evidenceStatus, linkEvidence, number, requiredRow, text } from './evidence.ts'

import type { CoverageResult } from '../query.ts'
import type { Entity, Evidence, EvidenceStatus, PageArgs } from './evidence.ts'
import type { DatabaseSync } from 'node:sqlite'

interface TrainerSpell {
  spell: Entity
  rank: string | null
  rankNumber: number | null
  rankEvidence?: Evidence
  lesson: Evidence & {
    id: string
    trainerId: string
    castSpell: Entity
    requirements: Record<string, unknown>
  }
  learns?: Evidence
  assignment: Evidence
}

export interface TrainerSpellsResult {
  npc: Entity
  status: EvidenceStatus
  spells: TrainerSpell[]
  nextCursor?: string
  coverage: CoverageResult
}

const trainerLessons = `
  WITH lessons AS (
    SELECT assignment.link_id AS assignment_id, assignment.to_id AS trainer_id,
      assignment.source, assignment.detail, taught.link_id AS taught_id, taught.to_id AS lesson_id,
      cast_link.to_id AS cast_id, learn.link_id AS learn_id,
      coalesce(learn.to_id, cast_link.to_id) AS spell_id,
      coalesce(spell.name_key, '') AS name_key,
      json_extract(spell.summary, '$.NameSubtext_lang') AS subtext,
      cast_spell.name_key AS cast_name_key
    FROM links AS assignment INDEXED BY links_from
    CROSS JOIN links AS taught INDEXED BY links_from ON
      taught.from_type = 'trainer' AND taught.from_id = assignment.to_id AND
      taught.relation = 'teaches' AND taught.to_type = 'trainer-spell'
    CROSS JOIN links AS cast_link INDEXED BY links_from ON
      cast_link.from_type = 'trainer-spell' AND cast_link.from_id = taught.to_id AND
      cast_link.relation = 'spell' AND cast_link.to_type = 'spell'
    LEFT JOIN links AS learn INDEXED BY links_from ON
      learn.from_type = 'spell' AND learn.from_id = cast_link.to_id AND
      learn.relation = 'learns-spell' AND learn.to_type = 'spell' AND
      json_extract(learn.detail, '$.effect') = 36 AND
      NOT EXISTS (SELECT 1 FROM links AS earlier INDEXED BY links_from
        WHERE earlier.from_type = 'spell' AND earlier.from_id = cast_link.to_id AND
          earlier.relation = 'learns-spell' AND earlier.to_type = 'spell' AND
          json_extract(earlier.detail, '$.effect') = 36 AND
          earlier.to_id = learn.to_id AND earlier.link_id < learn.link_id)
    LEFT JOIN records AS spell ON spell.type = 'spell' AND spell.id = coalesce(learn.to_id, cast_link.to_id)
    LEFT JOIN records AS cast_spell ON learn.to_id IS NOT NULL AND
      cast_spell.type = 'spell' AND cast_spell.id = cast_link.to_id
    WHERE assignment.from_type = 'npc' AND assignment.from_id = $id AND
      assignment.relation = 'trainer' AND assignment.to_type = 'trainer'
  ), filtered AS (
    SELECT * FROM lessons WHERE $query = '' OR spell_id = $query OR cast_id = $query OR
      instr(name_key, $query) > 0 OR instr(cast_name_key, $query) > 0 OR
      instr(name_key || ' ' || lower(subtext), $query) > 0
  )
`

export function trainerSpells(
  db: DatabaseSync,
  args: PageArgs & { query?: string }
): TrainerSpellsResult {
  const id = stringArg(args.id, 'id', 1024)
  const query =
    args.query === undefined || args.query === ''
      ? ''
      : stringArg(args.query, 'query').trim().toLowerCase()
  const limit = pageSize(args.limit)
  const scope = cursorScope(['trainer-spells', id, query])
  const [assignment, lesson, spell] =
    args.cursor === undefined ? ['0', '', ''] : decodeCursor(args.cursor, scope, 3)
  const position = {
    $id: id,
    $query: query,
    $assignment: cursorId(assignment),
    $lesson: lesson,
    $spell: spell
  }
  const cursorKey = '(assignment_id, lesson_id, spell_id)'
  const cursorParams = '($assignment, $lesson, $spell)'
  const rows = statement(
    db,
    `${trainerLessons}
      SELECT * FROM filtered WHERE ${cursorKey} ${args.cursor === undefined ? '>' : '>='} ${cursorParams}
      ORDER BY assignment_id, lesson_id, spell_id LIMIT $limit
    `
  ).all({ ...position, $limit: limit + (args.cursor === undefined ? 1 : 2) })
  if (args.cursor !== undefined) {
    const anchor = rows.shift()
    if (
      anchor?.assignment_id !== position.$assignment ||
      anchor.lesson_id !== lesson ||
      anchor.spell_id !== spell
    ) {
      throw new Error('Invalid cursor for this catalog')
    }
  }

  const record = statement(
    db,
    "SELECT source, locator, detail FROM records WHERE type = 'trainer-spell' AND id = ?"
  )
  const link = statement(db, 'SELECT * FROM links WHERE link_id = ?')
  const rankLink = statement(
    db,
    `
    SELECT source, detail FROM links INDEXED BY links_to
    WHERE to_type = 'spell' AND to_id = ? AND from_type = 'spell' AND relation = 'rank'
    ORDER BY link_id LIMIT 1
  `
  )
  const spells = rows.slice(0, limit).map((row): TrainerSpell => {
    const spellId = textColumn(row, 'spell_id')
    const castId = textColumn(row, 'cast_id')
    const lessonId = textColumn(row, 'lesson_id')
    const lessonRow = record.get(lessonId)
    const lessonEvidence = lessonRow
      ? { source: textColumn(lessonRow, 'source'), locator: textColumn(lessonRow, 'locator') }
      : linkEvidence(requiredRow(link, Number(row.taught_id)))
    const castSpell = entity(db, 'spell', castId)
    const rank = rankLink.get(spellId)
    const rankDetail = rank?.detail ? parseObject(rank, 'detail') : undefined
    const learns = row.learn_id === null ? undefined : requiredRow(link, Number(row.learn_id))
    const result: TrainerSpell = {
      spell: spellId === castId ? castSpell : entity(db, 'spell', spellId),
      rank: text(row.subtext),
      rankNumber: number(rankDetail?.rank),
      lesson: {
        id: lessonId,
        trainerId: textColumn(row, 'trainer_id'),
        castSpell,
        ...lessonEvidence,
        requirements: lessonRow?.detail ? parseObject(lessonRow, 'detail') : {}
      },
      assignment: linkEvidence(row)
    }
    if (rank) {
      result.rankEvidence = linkEvidence(rank, undefined, rankDetail)
    }
    if (learns) {
      result.learns = linkEvidence(learns, castSpell.evidence)
    }
    return result
  })
  const last = rows[limit - 1]
  const npc = entity(db, 'npc', id)
  return {
    npc,
    status: evidenceStatus(npc, spells.length > 0),
    spells,
    ...(rows.length > limit
      ? {
          nextCursor: encodeCursor(
            scope,
            String(last.assignment_id),
            textColumn(last, 'lesson_id'),
            textColumn(last, 'spell_id')
          )
        }
      : {}),
    coverage: coverage(db, { types: ['npc', 'trainer', 'trainer-spell', 'spell'] })
  }
}
