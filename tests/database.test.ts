import { getDatabase } from '../src/database.ts'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test'

let directory: string
const catalog = Buffer.from('small catalog fixture')
const snapshot = {
  bytes: catalog.length,
  sha256: createHash('sha256').update(catalog).digest('hex')
}
const tag = `database-${snapshot.sha256}`
const repository = 'denisdasilvarocha/woltk-data-mcp'
const releases = `https://api.github.com/repos/${repository}/releases`

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'wotlk-database-test-'))
  vi.stubEnv('WOTLK_DATA_GITHUB_TOKEN', undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(directory, { recursive: true, force: true })
})

function compressed(body: Buffer): Response {
  return new Response(Uint8Array.from(zstdCompressSync(body)))
}

test('rejects a corrupt database and can download and reuse the correct asset offline', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(compressed(Buffer.alloc(catalog.length)))
    .mockResolvedValueOnce(compressed(catalog))
  vi.stubGlobal('fetch', fetch)

  await expect(getDatabase(directory, snapshot)).rejects.toThrow('does not match')
  const database = await getDatabase(directory, snapshot)
  expect(fetch).toHaveBeenCalledWith(
    `https://github.com/${repository}/releases/download/${tag}/database`
  )
  expect(basename(database)).toBe('database')
  expect(readFileSync(database)).toEqual(catalog)
  vi.stubGlobal('fetch', () => {
    throw new Error('offline')
  })
  await expect(getDatabase(directory, snapshot)).resolves.toBe(database)
})

test('replaces a truncated cache entry with a verified download', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => compressed(catalog))
  vi.stubGlobal('fetch', fetch)
  const database = await getDatabase(directory, snapshot)
  truncateSync(database, 1)

  await expect(getDatabase(directory, snapshot)).resolves.toBe(database)
  expect(readFileSync(database)).toEqual(catalog)
})

test('downloads the named asset through the authenticated release API', async () => {
  const token = 'test-token'
  vi.stubEnv('WOTLK_DATA_GITHUB_TOKEN', token)
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json({
        assets: [
          { name: 'another-asset', id: 1 },
          { name: 'database', id: 2 }
        ]
      })
    )
    .mockResolvedValueOnce(compressed(catalog))
  vi.stubGlobal('fetch', fetch)
  const database = await getDatabase(directory, snapshot)
  expect(fetch).toHaveBeenNthCalledWith(1, `${releases}/tags/${tag}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }
  })
  expect(fetch).toHaveBeenNthCalledWith(2, `${releases}/assets/2`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/octet-stream' }
  })
  expect(readFileSync(database)).toEqual(catalog)
})
