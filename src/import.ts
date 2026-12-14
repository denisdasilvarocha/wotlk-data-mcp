import { importDbc } from './dbc.ts'
import { writeMissing } from './missing.ts'
import { importOffsets } from './offsets.ts'
import { writeStarter } from './starter.ts'
import { buildSearchIndex, catalogApplicationId, createWriter } from './storage.ts'
import { importWorld } from './world.ts'
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  renameSync
} from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

import type { Inputs } from './missing.ts'

function checkOutputParent(parent: string, packageDir: string): string {
  const real = realpathSync(parent)
  if (real === packageDir || real.startsWith(packageDir + sep)) {
    throw new Error('Choose an --output outside the package directory for local data.')
  }
  return real
}

function prepareDirectory(requested: string): string {
  const parent = dirname(requested)
  const packageDir = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
  let ancestor = parent
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) {
    ancestor = dirname(ancestor)
  }
  const realParent = checkOutputParent(ancestor, packageDir)
  if (ancestor !== parent) {
    mkdirSync(parent, { recursive: true })
    return checkOutputParent(parent, packageDir)
  }
  return realParent
}

async function buildSnapshot(next: string, inputs: Inputs): Promise<void> {
  using db = new DatabaseSync(next)
  chmodSync(next, 0o600)
  db.exec('PRAGMA cache_size = -65536; BEGIN IMMEDIATE')
  const writer = createWriter(db, { deferIndexes: true })
  writeStarter(writer)
  writeMissing(writer, inputs)
  if (inputs.lua) {
    const { importLua } = await import('./lua.ts')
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
  buildSearchIndex(db)
  db.exec('ANALYZE; COMMIT')
}

export async function importSnapshot(output: string, inputs: Inputs): Promise<void> {
  if (Object.values(inputs).some((path) => !path)) {
    throw new Error('Input paths must not be empty.')
  }
  const requested = resolve(output)
  const realParent = prepareDirectory(requested)
  const destination = join(realParent, basename(requested))
  const existing = lstatSync(destination, { throwIfNoEntry: false })
  if (existing && !existing.isFile()) {
    throw new Error('Choose another --output. This path is not a regular catalog file.')
  }
  if (existing) {
    let recognized = false
    using prior = new DatabaseSync(destination, { readOnly: true })
    try {
      recognized =
        prior.prepare('PRAGMA application_id').get()?.application_id === catalogApplicationId
    } catch (cause) {
      throw new Error('Choose another --output. This file is not a readable catalog.', { cause })
    }
    if (!recognized) {
      throw new Error('Choose another --output. This file is not a local wotlk-data-mcp snapshot.')
    }
  }

  using temp = mkdtempDisposableSync(join(realParent, '.wotlk-import-'))
  const next = join(temp.path, 'catalog.sqlite')
  await buildSnapshot(next, inputs)
  if (existing) {
    const current = lstatSync(destination, { throwIfNoEntry: false })
    if (current?.dev !== existing.dev || current.ino !== existing.ino) {
      throw new Error('Choose another --output. The existing catalog changed during import.')
    }
    renameSync(next, destination)
  } else {
    linkSync(next, destination)
  }
}
