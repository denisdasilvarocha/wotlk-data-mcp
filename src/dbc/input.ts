import { isObject } from '../shared/values.ts'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Layout } from './layout.ts'

export const build = 12340
export const headerBytes = 20

interface Input {
  directory: string
  revision: string
  prefix: string
  checksums?: Map<string, string>
}

export interface DbcFile {
  file: string
  data: Buffer
  sha256: string
  rows: number
  width: number
  strings: Buffer
}

function verifyManifest(root: string): Input {
  const manifestPath = join(root, 'manifest.json')
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (
    !isObject(manifest) ||
    manifest.format !== 1 ||
    !isObject(manifest.client) ||
    manifest.client.build !== build ||
    !['enUS', 'enGB'].includes(String(manifest.client.locale)) ||
    !Array.isArray(manifest.files)
  ) {
    throw new Error(`${manifestPath}: expected a format 1 build 12340 enUS/enGB client manifest`)
  }

  const checksums = new Map<string, string>()
  for (const entry of manifest.files) {
    if (!isObject(entry) || typeof entry.path !== 'string') {
      throw new Error(`${manifestPath}: a file entry has no path`)
    }
    if (!/^DBFilesClient\/[^/\\]+\.dbc$/i.test(entry.path)) {
      continue
    }
    const path = entry.path.toLowerCase()
    if (
      typeof entry.sha256 !== 'string' ||
      !/^[a-f\d]{64}$/i.test(entry.sha256) ||
      checksums.has(path)
    ) {
      throw new Error(`${manifestPath}: invalid or duplicate checksum for ${entry.path}`)
    }
    checksums.set(path, entry.sha256.toLowerCase())
  }

  if (checksums.size === 0) {
    throw new Error(`${manifestPath}: add a checksum entry for each DBC in DBFilesClient/`)
  }

  return {
    directory: join(root, 'DBFilesClient'),
    revision: `3.3.5a build ${build} (${String(manifest.client.locale)})`,
    prefix: 'DBFilesClient/',
    checksums
  }
}

function describeInput(directory: string): Input {
  if (existsSync(join(directory, 'manifest.json'))) {
    return verifyManifest(directory)
  }
  const buildPath = join(directory, 'build.info')
  if (!existsSync(buildPath) || readFileSync(buildPath, 'utf8').trim() !== String(build)) {
    throw new Error(
      `${directory}: supply an enUS/enGB build 12340 extraction with manifest.json and DBFilesClient/, or place build.info containing 12340 alongside the extracted English DBC files`
    )
  }
  return { directory, revision: `3.3.5a build ${build} (English, user-attested)`, prefix: '' }
}

export function invalidFile(file: string, reason: string): Error {
  return new Error(`${file}: ${reason}. Re-extract the original build 12340 English client data.`)
}

export function readTable(input: Input, filename: string, layout: Layout | undefined): DbcFile {
  const file = input.prefix + filename
  const data = readFileSync(join(input.directory, filename))
  const sha256 = createHash('sha256').update(data).digest('hex')
  if (input.checksums && input.checksums.get(file.toLowerCase()) !== sha256) {
    throw invalidFile(file, 'missing or mismatched manifest SHA-256')
  }
  if (data.length < headerBytes || data.toString('latin1', 0, 4) !== 'WDBC') {
    throw invalidFile(file, 'invalid WDBC signature or incomplete header')
  }
  const rows = data.readUInt32LE(4)
  const columns = data.readUInt32LE(8)
  const width = data.readUInt32LE(12)
  const stringBytes = data.readUInt32LE(16)
  if (layout && (width !== layout.width || columns !== layout.columns)) {
    throw invalidFile(
      file,
      `layout declares ${columns} columns and ${width} row bytes, expected ${layout.columns} columns and ${layout.width} row bytes`
    )
  }
  const stringStart = headerBytes + rows * width
  if (
    columns === 0 ||
    width === 0 ||
    stringBytes === 0 ||
    stringStart + stringBytes !== data.length
  ) {
    throw invalidFile(file, 'record and string block sizes do not match the file length')
  }
  const strings = data.subarray(stringStart)
  if (strings[0] !== 0 || strings.at(-1) !== 0) {
    throw invalidFile(file, 'expected a null-delimited WDBC string block')
  }
  return { file, data, sha256, rows, width, strings }
}

export function openInput(directory: string): Input & { files: Map<string, string> } {
  const input = describeInput(directory)
  const files = new Map<string, string>()
  for (const filename of readdirSync(input.directory).toSorted()) {
    if (!filename.toLowerCase().endsWith('.dbc')) {
      continue
    }
    const key = filename.slice(0, -4).toLowerCase()
    if (files.has(key)) {
      throw invalidFile(filename, 'duplicate case-insensitive DBC filename')
    }
    files.set(key, filename)
  }
  if (files.size === 0) {
    throw new Error(`${input.directory}: no extracted .dbc files found`)
  }
  const { checksums } = input
  if (checksums && checksums.size !== files.size) {
    throw new Error(`${input.directory}: the number of DBC files differs from manifest.json`)
  }

  return { ...input, files }
}
