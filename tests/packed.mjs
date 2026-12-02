import { assertItemLookup, callTool } from '../scripts/verify-catalog.mjs'
import { createWriter } from '../src/storage.ts'
import { evaluateCatalog } from './evaluate-catalog.mjs'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: { fixture: { type: 'boolean' }, archive: { type: 'string' } }
})

const packageName = 'wotlk-data-mcp'
const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const cwd = mkdtempSync(join(tmpdir(), 'wotlk-data-mcp-pack-'))
const windows = process.platform === 'win32'
const npm = windows ? process.execPath : 'npm'
const npmArgs = windows
  ? [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')]
  : []

const fixtureRecord = {
  type: 'item',
  id: '42',
  name: 'Packed Smoke Test Item',
  source: 'fixture',
  locator: 'fixture:42'
}

function prepareCatalog(manifest) {
  const catalog = values.fixture
    ? join(cwd, 'fixture.sqlite')
    : join(projectRoot, 'dist', 'catalog.sqlite')
  const db = new DatabaseSync(catalog, { readOnly: !values.fixture })
  try {
    if (values.fixture) {
      createWriter(db).record(fixtureRecord)
    } else {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM records').get().n, manifest.records)
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM links').get().n, manifest.relationships)
    }
  } finally {
    db.close()
  }
  return catalog
}

async function assertFixtureLookup(client) {
  const { type, id } = fixtureRecord
  const lookup = await callTool(client, 'get_record', { type, id })
  assert.deepEqual(lookup.structuredContent.record, fixtureRecord)
  assert.deepEqual(JSON.parse(lookup.content[0].text), lookup.structuredContent)
}

async function checkSnapshot(client) {
  await evaluateCatalog(client)
  const examples = [
    ['item', '49623', 'Shadowmourne'],
    ['spell', '133', 'Fireball'],
    ['lua-function', 'GetItemInfo', 'GetItemInfo']
  ]
  await Promise.all(
    examples.map(async ([type, id, name]) => {
      const lookup = await callTool(client, 'get_record', { type, id })
      const { record } = lookup.structuredContent
      assert.deepEqual([record?.type, record?.id, record?.name], [type, id, name])
      assert.deepEqual(JSON.parse(lookup.content[0].text), lookup.structuredContent)
    })
  )
  const stock = await callTool(client, 'search', {
    types: ['item'],
    query: 'Copper Bar',
    match: 'exact'
  })
  assert.deepEqual(
    stock.structuredContent.records.map(({ id }) => id),
    ['2840']
  )
  const { structuredContent: loot } = await callTool(client, 'get_item_sources', { id: '40402' })
  assert(loot.sources.some(({ owner, baseNpc }) => owner.id === '30061' && baseNpc?.id === '15990'))
  const { structuredContent: quest } = await callTool(client, 'get_record', {
    type: 'quest',
    id: '12801',
    view: 'full'
  })
  const [reward] = quest.record.gameplay.reputation.rewards
  assert.deepEqual([reward.factionId, reward.ordinaryAmount], ['1098', 3900])
  const { structuredContent: set } = await callTool(client, 'get_record', {
    type: 'itemset',
    id: '762',
    view: 'full'
  })
  const { listedItemCount, wearableSlotCount } = set.record.gameplay.itemSet
  assert.deepEqual([listedItemCount, wearableSlotCount], [8, 3])
}

try {
  const archive = values.archive
    ? resolve(values.archive)
    : join(
        cwd,
        execFileSync(
          npm,
          [...npmArgs, 'pack', projectRoot, '--ignore-scripts', '--loglevel=error'],
          {
            cwd,
            encoding: 'utf8'
          }
        ).trim()
      )
  execFileSync(
    npm,
    [...npmArgs, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', archive],
    { cwd, stdio: 'inherit' }
  )

  const installed = join(cwd, 'node_modules', packageName)
  const metadata = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
  const manifest = JSON.parse(readFileSync(join(installed, 'data', 'manifest.json'), 'utf8'))
  assert(!existsSync(join(installed, 'dist', 'catalog.sqlite')))
  const catalog = prepareCatalog(manifest)
  const bin = windows
    ? join(installed, metadata.bin[packageName])
    : join(cwd, 'node_modules', '.bin', packageName)
  const offline = process.allowedNodeEnvironmentFlags.has('--allow-net')
  const stdio = {
    command: windows ? process.execPath : bin,
    args: [...(windows ? [bin] : []), '--db', catalog],
    cwd,
    env: {
      XDG_DATA_HOME: cwd,
      ...(offline ? { NODE_OPTIONS: '--permission --allow-fs-read=*' } : {})
    }
  }
  const client = new Client(
    { name: 'packed-package-test', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  )
  const protocolErrors = []
  Object.assign(client, {
    onerror(error) {
      protocolErrors.push(error.message)
    }
  })

  try {
    await client.connect(new StdioClientTransport(stdio))
    assert.equal(client.getNegotiatedProtocolVersion(), '2026-07-28')
    const server = client.getServerVersion()
    assert.equal(server?.name, packageName)
    assert.equal(server?.version, metadata.version)
    assert(client.getInstructions()?.trim())
    if (values.fixture) {
      const { tools } = await client.listTools()
      assert(tools.some(({ name }) => name === 'get_record'))
      await assertFixtureLookup(client)
    } else {
      await checkSnapshot(client)
    }
  } finally {
    await client.close()
  }
  assert.deepEqual(protocolErrors, [])

  const legacy = new Client(
    { name: 'packed-package-legacy-test', version: '1.0.0' },
    { versionNegotiation: { mode: 'legacy' } }
  )
  try {
    await legacy.connect(new StdioClientTransport(stdio))
    assert.equal(legacy.getNegotiatedProtocolVersion(), '2025-11-25')
    if (values.fixture) {
      await assertFixtureLookup(legacy)
    } else {
      const { structuredContent } = await callTool(legacy, 'get_record', {
        type: 'item',
        id: '49623'
      })
      assertItemLookup(structuredContent)
    }
  } finally {
    await legacy.close()
  }

  const network = offline ? ' with network access denied' : ''
  const checks = values.fixture ? 'a fixture lookup' : 'tool discovery, gameplay, and Lua lookups'
  process.stdout.write(
    `Packed CLI passed modern and legacy stdio checks and ${checks}${network}.\n`
  )
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
