import { npcFacts } from '../gameplay-location.ts'
import { spellFacts } from '../gameplay-spell.ts'
import { detail } from '../query.ts'
import { rewardFacts } from '../rewards.ts'

import type { RecordKey } from '../query.ts'
import type { DatabaseSync } from 'node:sqlite'

type RecordRequest = RecordKey & {
  view?: 'compact' | 'facts' | 'full'
  coverage?: 'compact' | 'full'
}

export function readRecord(db: DatabaseSync, args: RecordRequest): object {
  if (!args.view || args.view === 'compact') {
    return detail(db, { ...args, view: 'compact' })
  }
  const data = detail(db, { ...args, view: 'full' })
  const { record } = data
  if (!record) {
    return data
  }
  const gameplay = rewardFacts(db, record) ?? npcFacts(db, record) ?? spellFacts(db, record)
  if (args.view === 'full') {
    return gameplay ? { ...data, record: { ...record, gameplay } } : data
  }
  const { detail: raw, ...summary } = record
  const api = record.type.startsWith('lua-')
    ? { signature: raw?.signature, description: raw?.description }
    : undefined
  const { source: _source, ...context } = data
  return { ...context, record: { ...summary, gameplay, api } }
}
