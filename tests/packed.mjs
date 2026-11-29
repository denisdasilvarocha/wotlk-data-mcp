import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const packageName = 'wotlk-data-mcp'
const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const cwd = mkdtempSync(join(tmpdir(), 'wotlk-data-mcp-pack-'))
const windows = process.platform === 'win32'
const npm = windows ? process.execPath : 'npm'
const npmArgs = windows
  ? [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')]
  : []

try {
  const archive = execFileSync(
    npm,
    [...npmArgs, 'pack', projectRoot, '--ignore-scripts', '--loglevel=error'],
    { cwd, encoding: 'utf8' }
  ).trim()
  execFileSync(
    npm,
    [...npmArgs, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', archive],
    { cwd, stdio: 'inherit' }
  )

  const installed = join(cwd, 'node_modules', packageName)
  const metadata = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
  const manifest = JSON.parse(readFileSync(join(installed, 'data', 'manifest.json'), 'utf8'))
  const db = new DatabaseSync(join(installed, 'dist', 'catalog.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM records').get().n, manifest.records)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM links').get().n, manifest.relationships)
  } finally {
    db.close()
  }
  const bin = windows
    ? join(installed, metadata.bin[packageName])
    : join(cwd, 'node_modules', '.bin', packageName)
  const offline = process.allowedNodeEnvironmentFlags.has('--allow-net')
  const nodeFlags = offline ? ['--permission', '--allow-fs-read=*'] : []
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [...nodeFlags, bin],
    cwd,
    env: { XDG_DATA_HOME: cwd }
  })
  const client = new Client({ name: 'packed-package-test', version: '1.0.0' })
  const protocolErrors = []
  Object.assign(client, {
    onerror(error) {
      protocolErrors.push(error.message)
    }
  })

  try {
    await client.connect(transport)
    const server = client.getServerVersion()
    assert.equal(server?.name, packageName)
    assert.equal(server?.version, metadata.version)
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(({ name }) => name).toSorted(), [
      'get_coverage',
      'get_record',
      'get_relationships',
      'search'
    ])
    const examples = [
      ['item', '49623', 'Shadowmourne'],
      ['spell', '133', 'Fireball'],
      ['lua-function', 'GetItemInfo', 'GetItemInfo']
    ]
    await Promise.all(
      examples.map(async ([type, id, name]) => {
        const lookup = await client.callTool({ name: 'get_record', arguments: { type, id } })
        assert.ok(!lookup.isError, JSON.stringify(lookup.content))
        const record = lookup.structuredContent?.record
        assert.deepEqual([record?.type, record?.id, record?.name], [type, id, name])
        assert.deepEqual(JSON.parse(lookup.content[0].text), lookup.structuredContent)
      })
    )
    const invalidArgs = [{ filters: { unknown: true } }, { cursor: 'invalid' }]
    const invalidResults = await Promise.all(
      invalidArgs.map((args) => client.callTool({ name: 'search', arguments: args }))
    )
    for (const invalid of invalidResults) {
      assert.equal(invalid.isError, true, JSON.stringify(invalid))
    }
  } finally {
    await client.close()
  }
  assert.deepEqual(protocolErrors, [])

  const network = offline ? ' with network access denied' : ''
  process.stdout.write(
    `Packed CLI passed initialization, tool discovery, and bundled gameplay and Lua lookups${network}.\n`
  )
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
