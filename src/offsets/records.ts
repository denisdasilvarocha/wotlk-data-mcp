import { offsetSummary } from '../offset-evidence.ts'

import type { CatalogRecord } from '../catalog-types.ts'

export const contextSource = 'offsets:windows-x86.md'

interface Declaration {
  namespace: string
  name: string
  value: string
  note?: string
  section: string
  line: number
}

interface StaticValue {
  qualifiedName: string
  name: string
  value: string
  kind: 'address' | 'field-offset'
  note?: string
  uncertainty?: string
  observedIn?: string
}

function* declarations(markdown: string): Generator<Declaration> {
  const namespace: string[] = []
  let section = ''
  let inCode = false
  for (const [index, raw] of markdown.split('\n').entries()) {
    const line = raw.trim()
    if (line === '```cpp' || (inCode && line === '```')) {
      inCode = !inCode
      namespace.length = 0
    } else if (!inCode && line.startsWith('## ')) {
      section = line.slice(3)
    } else if (inCode) {
      const opening = /^namespace (\w+) \{$/.exec(line)
      const field = /^constexpr uint32_t (\w+) = (0[xX][\da-fA-F]+|\d+);(?:\s*\/\/\s*(.+))?$/.exec(
        line
      )
      if (opening) {
        namespace.push(opening[1])
      } else if (line.startsWith('}')) {
        namespace.pop()
      } else if (field) {
        yield {
          namespace: namespace.join('::'),
          name: field[1],
          value: field[2],
          note: field[3],
          section,
          line: index + 1
        }
      }
    }
  }
}

function address(row: Declaration): StaticValue {
  return {
    qualifiedName: `${row.namespace}::${row.name}`,
    name: row.name,
    value: row.value,
    kind: 'address',
    note: row.note
  }
}

function containerField(row: Declaration): StaticValue | undefined {
  if (
    row.section !== 'Object types' ||
    row.namespace !== 'WoWOffsets::Object::CGItem_C' ||
    row.name !== 'GetBag'
  ) {
    return undefined
  }
  const observation =
    /\*\*CGContainer_C\*\* member \([^)]*returns `this\+(0[xX][\da-fA-F]+)`\)/.exec(row.note ?? '')
  if (!observation) {
    return undefined
  }
  const [, value] = observation
  const name = `this+${value}`
  return {
    qualifiedName: `WoWOffsets::Object::CGContainer_C::${name}`,
    name,
    value,
    kind: 'field-offset',
    note: `The catalog records a CGContainer_C member returning ${name}.`,
    uncertainty: 'The catalog does not identify the member at this displacement.',
    observedIn: `${row.namespace}::${row.name}`
  }
}

function offsetRecord(
  symbol: StaticValue,
  row: Declaration,
  file: string,
  source: string,
  subsystem: string,
  imageBase: string
): CatalogRecord {
  const summary = offsetSummary(
    {
      qualifiedName: symbol.qualifiedName,
      subsystem,
      value: symbol.value,
      kind: symbol.kind,
      platform: 'Windows x86',
      build: 12340,
      ...(symbol.uncertainty ? { uncertainty: symbol.uncertainty } : {})
    },
    symbol.note
  )
  return {
    type: 'offset',
    id: symbol.qualifiedName,
    name: symbol.name,
    source,
    locator: `${file}:${row.line}`,
    summary,
    detail: {
      section: row.section,
      addressConvention:
        symbol.kind === 'address' ? 'preferred-image VA' : 'object-relative byte displacement',
      ...(symbol.kind === 'address'
        ? { preferredImageBase: imageBase, conventionSource: contextSource }
        : {}),
      ...(symbol.note ? { note: symbol.note } : {}),
      ...(summary.uncertainty ? { uncertainty: summary.uncertainty } : {}),
      ...(summary.availability === 'absent' ? { declaredValue: symbol.value } : {}),
      ...(symbol.observedIn ? { observedIn: symbol.observedIn } : {})
    }
  }
}

export function* offsetRecords(
  file: string,
  source: string,
  contents: Buffer,
  imageBase: string
): Generator<CatalogRecord> {
  const subsystem = file.slice(0, -3)
  for (const row of declarations(contents.toString('utf8'))) {
    yield offsetRecord(address(row), row, file, source, subsystem, imageBase)
    const field = containerField(row)
    if (field) {
      yield offsetRecord(field, row, file, source, subsystem, imageBase)
    }
  }
}
