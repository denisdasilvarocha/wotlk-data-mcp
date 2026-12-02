import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, lstatSync, mkdirSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { setInterval } from 'node:timers/promises'
import { createZstdDecompress } from 'node:zlib'
import { z } from 'zod'

type Snapshot = { bytes: number; sha256: string }

const repository = 'denisdasilvarocha/wotlk-data-mcp'
const assetName = 'database'
const verificationName = '.verified'
const sqliteBusy = 5
const releaseSchema = z.object({
  assets: z.array(z.object({ id: z.int().positive(), name: z.string() }))
})

async function fetchDatabase(tag: string): Promise<Response> {
  const token = process.env.WOTLK_DATA_GITHUB_TOKEN
  if (!token) {
    return fetch(`https://github.com/${repository}/releases/download/${tag}/${assetName}`)
  }

  const releases = `https://api.github.com/repos/${repository}/releases`
  const authorization = `Bearer ${token}`
  const release = await fetch(`${releases}/tags/${tag}`, {
    headers: { authorization, accept: 'application/vnd.github+json' }
  })
  if (!release.ok) {
    await release.body?.cancel()
    throw new Error(`Cannot look up database release ${tag} (HTTP ${release.status}).`)
  }
  const { assets } = releaseSchema.parse(await release.json())
  const asset = assets.find(({ name }) => name === assetName)
  if (!asset) {
    throw new Error(`Release ${tag} has no ${assetName} asset.`)
  }
  return fetch(`${releases}/assets/${asset.id}`, {
    headers: { authorization, accept: 'application/octet-stream' }
  })
}

function fingerprint(path: string, snapshot: Snapshot): string | undefined {
  const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  if (entry?.isFile() && entry.size === BigInt(snapshot.bytes)) {
    const { dev, ino, size, birthtimeNs, ctimeNs, mtimeNs } = entry
    return `1:${snapshot.sha256}:${dev}:${ino}:${size}:${birthtimeNs}:${ctimeNs}:${mtimeNs}\n`
  }
  return undefined
}

async function hasFingerprint(path: string, expected: string): Promise<boolean> {
  try {
    return (await readFile(path, 'utf8')) === expected
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

async function hasDigest(path: string, expected: string): Promise<boolean> {
  const hash = createHash('sha256')
  await pipeline(
    createReadStream(path),
    async function hashChunks(chunks: AsyncIterable<Buffer>): Promise<void> {
      for await (const chunk of chunks) {
        hash.update(chunk)
      }
    }
  )
  return hash.digest('hex') === expected
}

function tryAcquire(lock: DatabaseSync): boolean {
  try {
    lock.exec('BEGIN IMMEDIATE')
    return true
  } catch (error) {
    if (
      !(error instanceof Error && 'errcode' in error && typeof error.errcode === 'number') ||
      (error.errcode & 0xff) !== sqliteBusy
    ) {
      throw error
    }
    return false
  }
}

async function acquire(lock: DatabaseSync): Promise<void> {
  if (tryAcquire(lock)) {
    return
  }
  for await (const _ of setInterval(100)) {
    if (tryAcquire(lock)) {
      return
    }
  }
}

async function downloadDatabase(output: string, snapshot: Snapshot): Promise<void> {
  const tag = `database-${snapshot.sha256}`
  process.stderr.write(`wotlk-data-mcp: Downloading ${assetName} from GitHub release ${tag}.\n`)
  const response = await fetchDatabase(tag)
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(
      `Cannot download ${assetName} from release ${tag} (HTTP ${response.status}). ` +
        'For a private repository, set WOTLK_DATA_GITHUB_TOKEN with Contents read access.'
    )
  }

  const hash = createHash('sha256')
  let bytes = 0
  await pipeline(
    response.body,
    createZstdDecompress(),
    async function* verify(chunks: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
      for await (const chunk of chunks) {
        bytes += chunk.length
        if (bytes > snapshot.bytes) {
          throw new Error('Downloaded database exceeds the expected size.')
        }
        hash.update(chunk)
        yield chunk
      }
    },
    createWriteStream(output, { flags: 'wx', mode: 0o600 })
  )
  if (bytes !== snapshot.bytes || hash.digest('hex') !== snapshot.sha256) {
    throw new Error('Downloaded database does not match the packaged manifest.')
  }
}

export async function getDatabase(
  dataDirectory: string,
  snapshot: Snapshot,
  { verify = false }: { verify?: boolean } = {}
): Promise<string> {
  const directory = join(dataDirectory, 'releases', snapshot.sha256)
  const database = join(directory, assetName)
  const verification = join(directory, verificationName)
  const staging = join(directory, '.download')
  const cached = verify ? undefined : fingerprint(database, snapshot)
  if (
    cached &&
    !lstatSync(staging, { throwIfNoEntry: false }) &&
    (await hasFingerprint(verification, cached))
  ) {
    return database
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 })
  // Keep the lock inode in place. SQLite releases the writer lock on close or process exit.
  const lock = new DatabaseSync(join(directory, '.download-lock.sqlite'))
  try {
    await acquire(lock)
    // Only the lock holder owns this staging path; remnants here have no live owner.
    // Older versions' .download-* directories lack ownership information and are not touched.
    if (lstatSync(staging, { throwIfNoEntry: false })) {
      await rm(staging, { recursive: true, force: true })
    }
    let current = fingerprint(database, snapshot)
    if (!verify && current && (await hasFingerprint(verification, current))) {
      return database
    }

    await mkdir(staging, { mode: 0o700 })
    try {
      if (
        !current ||
        !(await hasDigest(database, snapshot.sha256)) ||
        current !== fingerprint(database, snapshot)
      ) {
        const output = join(staging, assetName)
        await downloadDatabase(output, snapshot)
        await rename(output, database)
        // Rename can update ctime, so record the fingerprint of the published file.
        current = fingerprint(database, snapshot)
        if (!current) {
          throw new Error('Published database changed before verification could be recorded.')
        }
      }
      const stamp = join(staging, verificationName)
      await writeFile(stamp, current, { flag: 'wx', mode: 0o600 })
      await rename(stamp, verification)
      return database
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  } finally {
    lock.close()
  }
}
