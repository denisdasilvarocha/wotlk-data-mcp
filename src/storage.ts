import type { CatalogLink, CatalogRecord, CatalogWriter, Source } from './catalog-types.ts'
import type { DatabaseSync } from 'node:sqlite'

export const catalogApplicationId = 0x574f544c
const catalogVersion = 1

export function verifyCatalog(db: DatabaseSync): void {
  if (
    db.prepare('PRAGMA application_id').get()?.application_id !== catalogApplicationId ||
    db.prepare('PRAGMA user_version').get()?.user_version !== catalogVersion
  ) {
    throw new Error(
      'Incompatible catalog. Use the default database or rebuild with wotlk-data-mcp import.'
    )
  }
}

const schema = `
  PRAGMA application_id = ${catalogApplicationId};
  PRAGMA user_version = ${catalogVersion};
  CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    revision TEXT NOT NULL,
    build INTEGER NOT NULL CHECK (build = 12340),
    input TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    redistribution TEXT NOT NULL,
    purpose TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('loaded', 'skipped', 'missing')),
    rows INTEGER NOT NULL CHECK (rows >= 0),
    reason TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS source_types (
    source TEXT NOT NULL REFERENCES sources(id),
    type TEXT NOT NULL,
    PRIMARY KEY (source, type)
  ) WITHOUT ROWID, STRICT;

  CREATE TABLE IF NOT EXISTS records (
    type TEXT NOT NULL,
    id TEXT NOT NULL,
    id_key TEXT NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    source TEXT NOT NULL,
    locator TEXT NOT NULL,
    summary TEXT,
    detail TEXT,
    quality INTEGER,
    armor_subclass INTEGER,
    required_level INTEGER,
    item_level INTEGER,
    subsystem TEXT,
    PRIMARY KEY (type, id)
  ) WITHOUT ROWID, STRICT;

  CREATE TABLE IF NOT EXISTS links (
    link_id INTEGER PRIMARY KEY,
    from_type TEXT NOT NULL,
    from_id TEXT NOT NULL,
    relation TEXT NOT NULL,
    to_type TEXT NOT NULL,
    to_id TEXT NOT NULL,
    source TEXT NOT NULL,
    detail TEXT
  ) STRICT;
`

const indexes = `
  CREATE INDEX IF NOT EXISTS sources_by_type ON source_types (type, source);
  CREATE INDEX IF NOT EXISTS records_by_name ON records (name_key, type, id);
  CREATE INDEX IF NOT EXISTS records_by_type_name ON records (type, name_key, id);
  CREATE INDEX IF NOT EXISTS records_by_source_key ON records (id_key, type);
  CREATE INDEX IF NOT EXISTS records_by_item_filters
    ON records (quality, armor_subclass, required_level, item_level) WHERE type = 'item';
  CREATE INDEX IF NOT EXISTS records_by_item_level
    ON records (quality, armor_subclass, item_level) WHERE type = 'item';
  CREATE INDEX IF NOT EXISTS records_by_subsystem ON records (subsystem) WHERE type = 'offset';
  CREATE INDEX IF NOT EXISTS links_from ON links (from_type, from_id, link_id);
  CREATE INDEX IF NOT EXISTS links_to ON links (to_type, to_id, link_id);
`

export function buildSearchIndex(db: DatabaseSync): void {
  db.exec(indexes)
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'record_name_search'").get()) {
    return
  }
  db.exec(`
    CREATE VIRTUAL TABLE record_name_search USING fts5(
      name, record_type UNINDEXED, record_id UNINDEXED,
      tokenize = 'trigram case_sensitive 1', detail = none, columnsize = 0,
      content = '', contentless_unindexed = 1
    );
    INSERT INTO record_name_search (rowid, name, record_type, record_id)
      SELECT row_number() OVER (ORDER BY name_key, type, id),
        replace(replace(name_key, char(8216), ''''), char(8217), ''''), type, id
      FROM records INDEXED BY records_by_name;
  `)
}

function json(value: Record<string, unknown> | undefined): string | null {
  return value === undefined ? null : JSON.stringify(value)
}

function filterNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

export function createWriter(db: DatabaseSync, { deferIndexes = false } = {}): CatalogWriter {
  db.exec(schema)
  if (!deferIndexes) {
    db.exec(indexes)
  }
  const insertRecord = db.prepare(`
    INSERT INTO records (
      type, id, id_key, name, name_key, source, locator, summary, detail,
      quality, armor_subclass, required_level, item_level, subsystem
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertLink = db.prepare(`
    INSERT INTO links (from_type, from_id, relation, to_type, to_id, source, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const insertSource = db.prepare(`
    INSERT INTO sources (id, revision, build, input, sha256, redistribution, purpose, status, rows, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertSourceType = db.prepare('INSERT INTO source_types (source, type) VALUES (?, ?)')

  return {
    record({ type, id, name, source, locator, summary, detail }: CatalogRecord): void {
      const item = type === 'item' ? summary : undefined
      const armorSubclass = item?.armorSubclass ?? (item?.class === 4 ? item.subclass : null)
      const subsystem = summary?.subsystem
      insertRecord.run(
        type,
        id,
        id.toLowerCase(),
        name,
        name.toLowerCase(),
        source,
        locator,
        json(summary),
        json(detail),
        filterNumber(item?.quality),
        filterNumber(armorSubclass),
        filterNumber(item?.requiredLevel),
        filterNumber(item?.itemLevel),
        typeof subsystem === 'string' ? subsystem.toLowerCase() : null
      )
    },
    link({ fromType, fromId, relation, toType, toId, source, detail }: CatalogLink): void {
      insertLink.run(fromType, fromId, relation, toType, toId, source, json(detail))
    },
    source(source: Source): void {
      insertSource.run(
        source.id,
        source.revision,
        source.build,
        source.input,
        source.sha256,
        source.redistribution,
        source.purpose,
        source.status,
        source.rows,
        source.reason ?? null
      )
      for (const type of new Set(source.types)) {
        insertSourceType.run(source.id, type)
      }
    }
  }
}
