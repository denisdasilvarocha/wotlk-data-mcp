import { briefRecord, briefSearch } from '../agent-views/brief-records.ts'
import {
  briefLessons,
  briefLinks,
  briefMaterials,
  briefSources
} from '../agent-views/brief-services.ts'
import { readLessons, readLinks, readMaterials } from '../agent-views/lists.ts'
import { readRecord } from '../agent-views/records.ts'
import { readSources } from '../agent-views/source-overview.ts'
import { coverage, search } from '../query.ts'
import {
  coverageArgs,
  lessonArgs,
  linkArgs,
  materialArgs,
  recordArgs,
  searchArgs,
  sourceArgs
} from './schema.ts'

import type { Request } from './schema.ts'
import type { DatabaseSync } from 'node:sqlite'

const limit = 10

export function execute(db: DatabaseSync, { op, view = 'brief', ...args }: Request): object {
  if (args.fields && view !== 'brief') {
    throw new Error('Use fields with brief search or record')
  }
  switch (op) {
    case 'record': {
      const parsed = recordArgs.parse(args)
      if (view === 'brief') {
        return briefRecord(db, parsed)
      }
      if (view === 'compact' || view === 'facts' || view === 'full') {
        return readRecord(db, { ...parsed, view })
      }
      throw new Error('Record views are brief, compact, facts or full')
    }
    case 'search': {
      const parsed = { limit, ...searchArgs.parse(args) }
      if (view === 'brief') {
        return briefSearch(db, parsed)
      }
      if (view === 'detail') {
        return search(db, parsed)
      }
      throw new Error('Search views are brief or detail')
    }
    case 'links': {
      const parsed = linkArgs.parse(args)
      if (view === 'brief') {
        return briefLinks(db, { limit, ...parsed })
      }
      if (view === 'detail' || view === 'list' || view === 'summary') {
        return readLinks(db, { ...(view === 'summary' ? {} : { limit }), ...parsed, view })
      }
      throw new Error('Links views are brief, detail, list or summary')
    }
    case 'sources': {
      const parsed = sourceArgs.parse(args)
      const page = parsed.method === 'overview' ? parsed : { limit, ...parsed }
      if (view === 'brief') {
        return briefSources(db, page)
      }
      if (view === 'detail') {
        return readSources(db, page)
      }
      throw new Error('Sources views are brief or detail')
    }
    case 'materials': {
      const parsed = materialArgs.parse(args)
      if (view === 'brief') {
        return briefMaterials(db, parsed)
      }
      if (view === 'detail' || view === 'shopping') {
        return readMaterials(db, { ...parsed, view })
      }
      throw new Error('Materials views are brief, shopping or detail')
    }
    case 'lessons': {
      const parsed = { limit, ...lessonArgs.parse(args) }
      if (view === 'brief') {
        return briefLessons(db, parsed)
      }
      if (view === 'detail' || view === 'list') {
        return readLessons(db, { ...parsed, view })
      }
      throw new Error('Lessons views are brief, list or detail')
    }
    case 'coverage': {
      if (view !== 'brief') {
        throw new Error('Use coverage=full for domain details')
      }
      const parsed = coverageArgs.parse(args)
      return coverage(db, parsed.includeSources ? { limit, ...parsed } : parsed)
    }
    default:
      throw new Error('Unsupported operation')
  }
}
