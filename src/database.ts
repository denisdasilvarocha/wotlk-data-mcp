import { createHash } from 'node:crypto'
import { createWriteStream, lstatSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress } from 'node:zlib'
import { z } from 'zod'

type Snapshot = { bytes: number; sha256: string }

const repository = 'denisdasilvarocha/wotlk-data-mcp'
const assetName = 'database'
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

function completeCacheEntry(path: string, bytes: number): boolean {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  return entry?.isFile() === true && entry.size === bytes
}

export async function getDatabase(dataDirectory: string, snapshot: Snapshot): Promise<string> {
  const directory = join(dataDirectory, 'releases', snapshot.sha256)
  const database = join(directory, assetName)
  if (completeCacheEntry(database, snapshot.bytes)) {
    return database
  }

  await mkdir(directory, { recursive: true })
  const temp = await mkdtemp(join(directory, '.download-'))
  const output = join(temp, assetName)
  const tag = `database-${snapshot.sha256}`
  try {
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
    try {
      await rename(output, database)
    } catch (error) {
      if (!completeCacheEntry(database, snapshot.bytes)) {
        throw error
      }
    }
    return database
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
