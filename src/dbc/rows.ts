import { headerBytes, invalidFile } from './input.ts'

import type { DbcFields } from '../dbc-links.ts'
import type { DbcFile } from './input.ts'
import type { DbcField, Layout } from './layout.ts'

function readText(
  offset: number,
  strings: Buffer,
  cache: Map<number, string>,
  decoder: TextDecoder,
  context: string
): string {
  const cached = cache.get(offset)
  if (cached !== undefined) {
    return cached
  }
  if (offset >= strings.length) {
    throw invalidFile(context, `string offset ${offset} is outside its string block`)
  }
  const end = strings.indexOf(0, offset)
  if (end < 0) {
    throw invalidFile(context, `unterminated string at offset ${offset}`)
  }
  let value: string
  try {
    value = decoder.decode(strings.subarray(offset, end))
  } catch {
    throw invalidFile(context, `string at offset ${offset} is not valid UTF-8`)
  }
  cache.set(offset, value)
  return value
}

function readField(
  bytes: Buffer,
  offset: number,
  field: DbcField,
  strings: Buffer,
  cache: Map<number, string>,
  decoder: TextDecoder,
  context: string
): string | number {
  switch (field.code) {
    case 'u8':
      return bytes.readUInt8(offset)
    case 'i8':
      return bytes.readInt8(offset)
    case 'u32':
      return bytes.readUInt32LE(offset)
    case 'i32':
      return bytes.readInt32LE(offset)
    case 'f32': {
      const value = bytes.readFloatLE(offset)
      if (!Number.isFinite(value)) {
        throw invalidFile(context, `nonfinite value in ${field.name}`)
      }
      return value
    }
    case 'l':
    case 's': {
      for (let index = 1; index < field.columns - 1; index += 1) {
        if (bytes.readUInt32LE(offset + 4 * index) >= strings.length) {
          throw invalidFile(context, `localized ${field.name} offset is outside its string block`)
        }
      }
      return readText(bytes.readUInt32LE(offset), strings, cache, decoder, context)
    }
    default:
      throw new Error(`Unsupported pinned DBC field format ${field.code}`)
  }
}

function rowKey(keys: string[], row: number, fields: DbcFields, unverified?: DbcFields): string {
  if (keys.length === 0) {
    return String(row)
  }
  if (keys.length === 1) {
    const [key] = keys
    return String(fields[key] ?? unverified?.[key])
  }
  return keys.map((key) => fields[key] ?? unverified?.[key]).join(':')
}

export function readRows(
  { data, file, rows, strings, width }: DbcFile,
  layout: Layout,
  write: (id: string, locator: string, fields: DbcFields, unverified?: DbcFields) => void
): void {
  const cache = new Map<number, string>()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const ids = new Set<string>()
  for (let row = 0; row < rows; row += 1) {
    const start = headerBytes + row * width
    const locator = `${file}#row=${row + 1}`
    const fields: DbcFields = {}
    let unverified: DbcFields | undefined
    for (const field of layout.fields) {
      const offset = start + field.offset
      const destination = field.uncertain ? (unverified ??= {}) : fields
      if (field.count === 1) {
        destination[field.name] = readField(data, offset, field, strings, cache, decoder, locator)
      } else {
        const values = []
        for (let index = 0; index < field.count; index += 1) {
          values.push(
            readField(data, offset + index * field.stride, field, strings, cache, decoder, locator)
          )
        }
        destination[field.name] = values
      }
    }

    const id = rowKey(layout.keys, row, fields, unverified)
    if (ids.has(id)) {
      throw invalidFile(locator, `duplicate source key ${id}`)
    }
    ids.add(id)
    write(id, locator, fields, unverified)
  }
}
