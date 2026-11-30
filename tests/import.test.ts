import { importSnapshot } from '../src/import.ts'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
  const temp = mkdtempSync(join(tmpdir(), 'wotlk-snapshot-test-'))
  const output = join(temp, 'catalog.sqlite')
  try {
    await importSnapshot(output, { offsets })
    const old = new DatabaseSync(output, { readOnly: true })
    try {
      const count = 'SELECT count(*) AS total FROM records'
      const before = old.prepare(count).get()
      await importSnapshot(output, {})
      const next = new DatabaseSync(output, { readOnly: true })
      try {
        expect(next.prepare(count).get()?.total).toEqual(1)
        expect(old.prepare(count).get()).toEqual(before)
      } finally {
        next.close()
      }
      await importSnapshot(output, { offsets })
      const good = readFileSync(output)
      await expect(importSnapshot(output, { lua: temp })).rejects.toThrow('Copy the pinned file')
      expect(readFileSync(output)).toEqual(good)
      const restored = new DatabaseSync(output, { readOnly: true })
      try {
        expect(restored.prepare(count).get()).toEqual(before)
      } finally {
        restored.close()
      }
    } finally {
      old.close()
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('an empty input path cannot create a snapshot with missing provenance', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'wotlk-input-test-'))
  const output = join(temp, 'catalog.sqlite')
  try {
    await expect(importSnapshot(output, { offsets: '' })).rejects.toThrow('must not be empty')
    expect(existsSync(output)).toBe(false)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('an unrelated output survives a mistaken import', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'wotlk-output-test-'))
  const output = join(temp, 'notes.txt')
  try {
    writeFileSync(output, 'keep me')
    await expect(importSnapshot(output, { offsets })).rejects.toThrow('Choose another --output')
    expect(readFileSync(output, 'utf8')).toBe('keep me')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('first publication does not overwrite a file that appeared during the build', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wotlk-publish-test-'))
  const output = join(directory, 'catalog.sqlite')
  try {
    await expect(importSnapshot(output, { world: directory })).rejects.toMatchObject({
      code: 'EEXIST'
    })
    expect(readFileSync(output, 'utf8')).toBe('created during import')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a local import cannot write inside the distributable package', async () => {
  const prefix = fileURLToPath(new URL('../.wotlk-test-', import.meta.url))
  const directory = mkdtempSync(prefix)
  try {
    const parent = join(directory, 'not-created', 'nested')
    await expect(importSnapshot(join(parent, 'catalog.sqlite'), { offsets })).rejects.toThrow(
      'outside the package directory'
    )
    expect(existsSync(join(directory, 'not-created'))).toBe(false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
