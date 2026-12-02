import { lootTemplateNames } from './loot.ts'
import { entity, lootId, numeric } from './shared.ts'

import type { RowEvidence, TableDefinition } from './shared.ts'

function writeCondition({ id, row, link, group }: RowEvidence): void {
  const sourceType = numeric(row.SourceTypeOrReferenceId)
  const sourceGroup = String(row.SourceGroup)
  const sourceEntry = String(row.SourceEntry)
  const sourceTable = lootTemplateNames[sourceType - 1]
  if (sourceTable) {
    link(
      'loot-entry',
      `${lootId(sourceTable, sourceGroup)}:${sourceEntry}`,
      'condition',
      'condition',
      id
    )
  }
  if (sourceType === 14) {
    link('gossip-menu', sourceGroup, 'text-condition', 'condition', id, { textId: row.SourceEntry })
  }
  if (sourceType === 15) {
    link('gossip-option', `${sourceGroup}:${sourceEntry}`, 'condition', 'condition', id)
  }
  if (sourceType === 16) {
    link('npc', row.SourceEntry, 'vehicle-condition', 'condition', id)
  }
  if (sourceType === 17) {
    link('spell', row.SourceEntry, 'condition', 'condition', id)
  }
  if (sourceType === 18) {
    link('npc-spell-click', `${sourceGroup}:${sourceEntry}`, 'condition', 'condition', id)
  }
  if (sourceType === 19) {
    link('quest', row.SourceEntry, 'condition', 'condition', id)
  }
  if (sourceType === 21) {
    link('npc', row.SourceGroup, 'vehicle-spell-condition', 'condition', id, {
      spellId: row.SourceEntry
    })
  }
  if (sourceType === 23) {
    link('npc', sourceGroup, 'vendor-condition', 'condition', id, { itemId: row.SourceEntry })
  }
  if (sourceType === 30) {
    link('area-trigger', row.SourceEntry, 'condition', 'condition', id)
  }
  if (sourceType < 0) {
    const reference = String(-sourceType)
    group(
      'condition-group',
      reference,
      `Condition group ${reference}`,
      `SourceTypeOrReferenceId=${sourceType}`
    )
    link('condition-group', reference, 'condition', 'condition', id)
  }
  const reference = numeric(row.ConditionTypeOrReference)
  if (reference < 0) {
    link('condition', id, 'references-condition-group', 'condition-group', -reference)
  }
}

export const conditions: TableDefinition = {
  ...entity(
    'condition',
    'Server conditions including loot, gossip, quest and vendor restrictions',
    [
      'SourceTypeOrReferenceId',
      'SourceGroup',
      'SourceEntry',
      'SourceId',
      'ElseGroup',
      'ConditionTypeOrReference',
      'ConditionTarget',
      'ConditionValue1',
      'ConditionValue2',
      'ConditionValue3',
      'ConditionStringValue1'
    ],
    { names: ['Comment'], write: writeCondition }
  ),
  types: ['condition', 'condition-group']
}
