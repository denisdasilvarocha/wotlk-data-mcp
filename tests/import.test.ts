import { importSnapshot } from '../src/import.ts'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vite-plus/test'

const offsets = fileURLToPath(new URL('../docs/offsets/', import.meta.url))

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

test('a local import cannot write inside the distributable package', async () => {
  const prefix = fileURLToPath(new URL('../.wotlk-test-', import.meta.url))
  const directory = mkdtempSync(prefix)
  try {
    await expect(importSnapshot(join(directory, 'catalog.sqlite'), { offsets })).rejects.toThrow(
      'outside the package directory'
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
