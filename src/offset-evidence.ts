export function offsetWarning(note: unknown): string | undefined {
  return typeof note === 'string'
    ? /\*\*(?:uncertain|label unverified|not present[^*]*)\*\*.*|\bUNVERIFIED:.*/i.exec(note)?.[0]
    : undefined
}

export function offsetSummary(
  summary: Record<string, unknown>,
  note: unknown
): Record<string, unknown> {
  const uncertainty = offsetWarning(note)
  if (!uncertainty || summary.uncertainty === uncertainty) {
    return summary
  }
  if (/^\*\*not present\b/i.test(uncertainty)) {
    const { value: _value, ...rest } = summary
    return { ...rest, availability: 'absent', uncertainty }
  }
  return { ...summary, uncertainty }
}
