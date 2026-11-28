import { writeMissing } from '../src/missing.ts'
import { writeStarter } from '../src/starter.ts'
import { createWriter } from '../src/storage.ts'
import { rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const target = new URL('../dist/starter.sqlite', import.meta.url)
rmSync(target, { force: true })
const db = new DatabaseSync(target)
try {
  const writer = createWriter(db)
  writeStarter(writer)
  writeMissing(writer, {})
} finally {
  db.close()
}
