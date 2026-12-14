import { createHash } from 'node:crypto'
import { createWriteStream, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { createZstdDecompress } from 'node:zlib'

const directory = new URL('../data/', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'))
const dist = fileURLToPath(new URL('../dist/', import.meta.url))

function* archiveParts() {
  for (const { file, sha256 } of manifest.parts) {
    const part = readFileSync(new URL(file, directory))
    if (createHash('sha256').update(part).digest('hex') !== sha256) {
      throw new Error(`Checksum mismatch for data/${file}. Restore the part from Git and rebuild.`)
    }
    yield part
  }
}

const temp = await mkdtemp(join(dist, '.restore-'))
const restored = join(temp, 'catalog.sqlite')
try {
  const hash = createHash('sha256')
  let bytes = 0
  await pipeline(
    archiveParts(),
    createZstdDecompress({ chunkSize: 256 * 1024 }),
    async function* verify(chunks) {
      for await (const chunk of chunks) {
        bytes += chunk.length
        if (bytes > manifest.bytes) {
          throw new Error('Restored catalog exceeds the expected size.')
        }
        hash.update(chunk)
        yield chunk
      }
    },
    createWriteStream(restored, { flags: 'wx' })
  )
  if (bytes !== manifest.bytes || hash.digest('hex') !== manifest.sha256) {
    throw new Error('Restored catalog does not match data/manifest.json.')
  }
  await rename(restored, join(dist, 'catalog.sqlite'))
} finally {
  await rm(temp, { recursive: true, force: true })
}
