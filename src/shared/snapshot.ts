import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress } from 'node:zlib'

export type Snapshot = { bytes: number; sha256: string }

export async function hasDigest(path: string | URL, expected: string): Promise<boolean> {
  const hash = createHash('sha256')
  const chunks: AsyncIterable<Buffer> = createReadStream(path, { highWaterMark: 256 * 1024 })
  for await (const chunk of chunks) {
    hash.update(chunk)
  }
  return hash.digest('hex') === expected
}

export async function writeSnapshot(
  input: AsyncIterable<Uint8Array> | NonNullable<Response['body']>,
  output: string,
  snapshot: Snapshot,
  source: 'release' | 'archive'
): Promise<void> {
  const hash = createHash('sha256')
  let bytes = 0
  const download = source === 'release'
  const origin = download ? 'Downloaded database' : 'Restored catalog'
  await pipeline(
    input,
    createZstdDecompress({ chunkSize: 256 * 1024 }),
    async function* verify(chunks: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
      for await (const chunk of chunks) {
        bytes += chunk.length
        if (bytes > snapshot.bytes) {
          throw new Error(`${origin} exceeds the expected size.`)
        }
        hash.update(chunk)
        yield chunk
      }
    },
    createWriteStream(output, { flags: 'wx', mode: download ? 0o600 : undefined })
  )
  if (bytes !== snapshot.bytes || hash.digest('hex') !== snapshot.sha256) {
    const manifest = download ? 'the packaged manifest' : 'data/manifest.json'
    throw new Error(`${origin} does not match ${manifest}.`)
  }
}
