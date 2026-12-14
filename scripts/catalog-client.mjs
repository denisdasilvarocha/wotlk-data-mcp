import assert from 'node:assert/strict'

export async function discover(client) {
  const { tools } = await client.listTools()
  assert.deepEqual(
    tools.map(({ name }) => name),
    ['lookup']
  )
  const { requests } = tools[0].inputSchema.properties
  assert.equal(requests.type, 'array')
  const schema = requests.items.properties
  assert.deepEqual(schema.op.enum.toSorted(), [
    'coverage',
    'lessons',
    'links',
    'materials',
    'record',
    'search',
    'sources'
  ])
  assert.deepEqual(schema.match.enum.toSorted(), ['contains', 'exact', 'prefix'])
  assert.equal(schema.filters.properties.spellRank.type, 'integer')
  assert.equal(schema.filters.properties.inventoryType.type, 'integer')
  assert.deepEqual(schema.filters.properties.acquisitionMethod.enum.toSorted(), [
    'craft',
    'loot',
    'quest',
    'vendor'
  ])
  assert.equal(schema.id.type, 'string')
  assert.equal(schema.quantity.type, 'integer')
  assert.deepEqual(schema.view.enum.toSorted(), [
    'brief',
    'compact',
    'detail',
    'facts',
    'full',
    'list',
    'shopping',
    'summary'
  ])
  assert.deepEqual(schema.direction.enum.toSorted(), ['both', 'incoming', 'outgoing'])
  assert.deepEqual(schema.coverage.enum.toSorted(), ['compact', 'full'])
  assert.equal(schema.includeSources.type, 'boolean')
  assert.deepEqual(schema.method.enum.toSorted(), [
    'all',
    'craft',
    'loot',
    'overview',
    'quest',
    'vendor'
  ])
  assert.equal(schema.limit.type, 'integer')
  assert.equal(schema.cursor.type, 'string')
}

export function lookup(requests) {
  return { name: 'lookup', arguments: { requests } }
}

export async function batch(client, requests) {
  const result = await client.callTool(lookup(requests))
  if (result.isError) {
    assert.fail(`${JSON.stringify(requests)}: ${JSON.stringify(result.content)}`)
  }
  assert(result.structuredContent, 'lookup must return structuredContent')
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
  const { results } = result.structuredContent
  assert.equal(results.length, requests.length)
  return results
}

export function detailed(op, args) {
  const view = op === 'coverage' ? undefined : op === 'record' ? 'compact' : 'detail'
  return { op, view, ...args }
}

export async function read(client, op, args) {
  const [result] = await batch(client, [detailed(op, args)])
  return result
}

export async function checkInvalid(client, op, args) {
  const request = { op, ...args }
  const result = await client.callTool(lookup([request]))
  assert.equal(result.isError, true, JSON.stringify(request))
}
