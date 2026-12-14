type Row = Record<string, unknown>

export function compactRows(entries: Row[]): object {
  const keys = new Set(entries.flatMap((entry) => Object.keys(entry)))
  const common: Row = {}
  const columns: string[] = []
  for (const key of keys) {
    const first = entries[0][key]
    if (entries.every((entry) => entry[key] === undefined)) {
      continue
    }
    if (entries.length > 1 && entries.every((entry) => entry[key] === first)) {
      common[key] = first
    } else {
      columns.push(key)
    }
  }
  const rows = entries.map((entry) => columns.map((key) => entry[key] ?? null))
  return { common, columns, rows }
}
