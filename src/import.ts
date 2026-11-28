import { importDbc } from './dbc.ts'
import { importLua } from './lua.ts'
import { writeMissing } from './missing.ts'
import { importOffsets } from './offsets.ts'
import { writeStarter } from './starter.ts'
import { catalogApplicationId, createWriter } from './storage.ts'
import { importWorld } from './world.ts'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

import type { Inputs } from './missing.ts'

export async function importSnapshot(output: string, inputs: Inputs): Promise<void> {
  const destination = resolve(output)
  const parent = dirname(destination)
  mkdirSync(parent, { recursive: true })
  const packageDir = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
  const realParent = realpathSync(parent)
  if (realParent === packageDir || realParent.startsWith(packageDir + sep)) {
    throw new Error('Choose an --output outside the package directory for local data.')
  }
  if (existsSync(destination)) {
    let recognized = false
    const prior = new DatabaseSync(destination, { readOnly: true })
    try {
      recognized =
        prior.prepare('PRAGMA application_id').get()?.application_id === catalogApplicationId
    } catch (cause) {
      throw new Error('Choose another --output. This file is not a readable catalog.', { cause })
    } finally {
      prior.close()
    }
    if (!recognized) {
      throw new Error('Choose another --output. This file is not a local wotlk-data-mcp snapshot.')
    }
  }

  const temp = mkdtempSync(join(parent, '.wotlk-import-'))
  const next = join(temp, 'catalog.sqlite')
  try {
    const db = new DatabaseSync(next)
    try {
      chmodSync(next, 0o600)
      db.exec('PRAGMA cache_size = -65536; BEGIN IMMEDIATE')
      const writer = createWriter(db)
      writeStarter(writer)
      writeMissing(writer, inputs)
      if (inputs.lua) {
        importLua(inputs.lua, writer)
      }
      if (inputs.offsets) {
        importOffsets(inputs.offsets, writer)
      }
      if (inputs.dbc) {
        importDbc(inputs.dbc, writer)
      }
      if (inputs.world) {
        await importWorld(inputs.world, writer)
      }
      db.exec('ANALYZE; COMMIT')
    } finally {
      db.close()
    }
    renameSync(next, destination)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
