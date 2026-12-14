import type { CoverageResult } from '../query.ts'

export function briefCoverage(
  coverage: CoverageResult,
  mode?: 'full' | 'compact'
): object | undefined {
  if (mode === 'full') {
    return coverage
  }
  if (coverage.status === 'loaded') {
    return undefined
  }
  const gaps = coverage.domains.filter(({ status }) => status !== 'loaded')
  return { status: coverage.status, domains: gaps.length ? gaps : undefined }
}
