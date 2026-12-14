import type { CatalogWriter } from '../catalog-types.ts'

const frameXmlRevision = '9640af74c40affd56fd46d6815917f96fc5c9540'
const frameXmlUrl = `https://github.com/Gethe/wow-ui-source/blob/${frameXmlRevision}/FrameXML`
const containerFrameUrl = `${frameXmlUrl}/ContainerFrame.lua`
const unitFrameUrl = `${frameXmlUrl}/UnitFrame.lua`
const containerFrameSource = 'framexml-container-frame'
const unitFrameSource = 'framexml-unit-frame'

interface ClaimEvidence {
  source: string
  locator: string
  url?: string
  claim: string
  returnPositions?: number[]
}

export function writeFrameSources(writer: CatalogWriter): void {
  writer.source({
    id: containerFrameSource,
    revision: frameXmlRevision,
    build: 12340,
    input: containerFrameUrl,
    sha256: '3ffd924449f569cbfc38b5c4af2d5e6f377d94a99c3e7ae97d751fdf8c1ed724',
    redistribution: 'unverified',
    purpose: 'Build-12340 corroboration of GetItemInfo call sites',
    status: 'loaded',
    rows: 2,
    types: ['lua-function']
  })
  writer.source({
    id: unitFrameSource,
    revision: frameXmlRevision,
    build: 12340,
    input: unitFrameUrl,
    sha256: '4b44e519d2a1f5edbbb0c130aa93b408dea2139c8a2be7a64946dda13ce9ddde',
    redistribution: 'unverified',
    purpose: 'Build-12340 corroboration of event registration and widget method use',
    status: 'loaded',
    rows: 2,
    types: ['lua-event', 'lua-method']
  })
}

export function itemInfoEvidence(source: string, locator: string): ClaimEvidence[] {
  return [
    {
      source,
      locator: `${locator}/signature`,
      claim: 'The signature documents three alternative one-argument forms.'
    },
    {
      source: containerFrameSource,
      locator: 'L661',
      url: `${containerFrameUrl}#L661`,
      claim: 'A call supplies an item link and uses the third return as item quality.',
      returnPositions: [3]
    },
    {
      source: containerFrameSource,
      locator: 'L686',
      url: `${containerFrameUrl}#L686`,
      claim:
        'A call supplies an item link and uses the first and third returns as item name and quality.',
      returnPositions: [1, 3]
    }
  ]
}

export function unitFrameEvidence(locator: string, claim: string): ClaimEvidence[] {
  return [{ source: unitFrameSource, locator, url: `${unitFrameUrl}#${locator}`, claim }]
}
