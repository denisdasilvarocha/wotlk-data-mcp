import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DisposableTempDir } from 'node:fs'

export function temporaryDirectory(): DisposableTempDir {
  return mkdtempDisposableSync(join(tmpdir(), 'wotlk-test-'))
}
