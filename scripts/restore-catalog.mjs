import manifest from '../data/manifest.json' with { type: 'json' }
import { hasDigest, writeSnapshot } from '../src/shared/snapshot.ts'
import { createReadStream } from 'node:fs'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

async function* verifiedPart({ file, sha256 }) {
  const part = new URL(`../data/${file}`, import.meta.url)
  if (!(await hasDigest(part, sha256))) {
    throw new Error(`Checksum mismatch for data/${file}. Restore the part from Git and rebuild.`)
  }
  yield* createReadStream(part)
}

async function* archiveParts() {
  for (const part of manifest.parts) {
    yield* verifiedPart(part)
  }
}

const temp = await mkdtemp(join(dist, '.restore-'))
const restored = join(temp, 'catalog.sqlite')
try {
  await writeSnapshot(archiveParts(), restored, manifest, 'archive')
  await rename(restored, join(dist, 'catalog.sqlite'))
} finally {
  await rm(temp, { recursive: true, force: true })
}
