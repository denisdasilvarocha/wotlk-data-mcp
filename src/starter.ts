import { createHash } from 'node:crypto'

import type { CatalogWriter } from './catalog-types.ts'

export function writeStarter(writer: CatalogWriter): void {
  const identity = { name: 'World of Warcraft 3.3.5a', version: '3.3.5a', build: 12340 } as const
  const source = 'starter:build'
  writer.source({
    id: source,
    revision: '1',
    build: identity.build,
    input: 'src/starter.ts',
    sha256: createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
    redistribution: 'cleared: originally authored build identity',
    purpose: 'Identifies the original Wrath client covered by this reference.',
    status: 'loaded',
    rows: 1,
    types: ['build']
  })
  writer.record({
    type: 'build',
    id: String(identity.build),
    name: identity.name,
    source,
    locator:
      'https://github.com/Gethe/wow-ui-source/commit/9640af74c40affd56fd46d6815917f96fc5c9540',
    summary: { version: identity.version, build: identity.build }
  })
}
