import { importSnapshot } from '../src/import.ts'
import { temporaryDirectory } from './fixtures/directory.ts'
import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vite-plus/test'

const offsets = fileURLToPath(new URL('../docs/offsets/', import.meta.url))

vi.mock('../src/world.ts', () => ({
  async importWorld(directory: string): Promise<void> {
    await Promise.resolve()
    writeFileSync(join(directory, 'catalog.sqlite'), 'created during import', { flag: 'wx' })
  }
}))

test('replacement is repeatable and a failed rebuild preserves the reader snapshot', async () => {
  using temp = temporaryDirectory()
  const output = join(temp.path, 'catalog.sqlite')
  const count = 'SELECT count(*) AS total FROM records'
  await importSnapshot(output, { offsets })
  using old = new DatabaseSync(output, { readOnly: true })
  const before = old.prepare(count).get()
  await importSnapshot(output, {})
  using next = new DatabaseSync(output, { readOnly: true })
  expect(next.prepare(count).get()?.total).toEqual(1)
  expect(old.prepare(count).get()).toEqual(before)

  await importSnapshot(output, { offsets })
  const good = readFileSync(output)
  await expect(importSnapshot(output, { lua: temp.path })).rejects.toThrow('Copy the pinned file')
  expect(readFileSync(output).equals(good)).toBe(true)
  using restored = new DatabaseSync(output, { readOnly: true })
  expect(restored.prepare(count).get()).toEqual(before)
})

test('an empty input path cannot create a snapshot with missing provenance', async () => {
  using temp = temporaryDirectory()
  const output = join(temp.path, 'catalog.sqlite')
  await expect(importSnapshot(output, { offsets: '' })).rejects.toThrow('must not be empty')
  expect(existsSync(output)).toBe(false)
})

test('an unrelated output survives a mistaken import', async () => {
  using temp = temporaryDirectory()
  const output = join(temp.path, 'notes.txt')
  writeFileSync(output, 'keep me')
  await expect(importSnapshot(output, { offsets })).rejects.toThrow('Choose another --output')
  expect(readFileSync(output, 'utf8')).toBe('keep me')
})

test('first publication does not overwrite a file that appeared during the build', async () => {
  using temp = temporaryDirectory()
  const output = join(temp.path, 'catalog.sqlite')
  await expect(importSnapshot(output, { world: temp.path })).rejects.toMatchObject({
    code: 'EEXIST'
  })
  expect(readFileSync(output, 'utf8')).toBe('created during import')
})

test('a local import cannot write inside the distributable package', async () => {
  const prefix = fileURLToPath(new URL('../.wotlk-test-', import.meta.url))
  using temp = mkdtempDisposableSync(prefix)
  const parent = join(temp.path, 'not-created', 'nested')
  await expect(importSnapshot(join(parent, 'catalog.sqlite'), { offsets })).rejects.toThrow(
    'outside the package directory'
  )
  expect(existsSync(join(temp.path, 'not-created'))).toBe(false)
})
