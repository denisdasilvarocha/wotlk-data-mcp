import { entity, linkLoot, numeric, stagedRow } from './shared.ts'

import type { RowEvidence, TableDefinition } from './shared.ts'

const objectTypes = [
  'door',
  'button',
  'questgiver',
  'chest',
  'binder',
  'generic',
  'trap',
  'chair',
  'spell-focus',
  'text',
  'goober',
  'transport',
  'area-damage',
  'camera',
  'map-object',
  'moving-transport',
  'duel-flag',
  'fishing-node',
  'ritual',
  'mailbox',
  'unused-20',
  'guard-post',
  'spellcaster',
  'meeting-stone',
  'flag-stand',
  'fishing-hole',
  'flag-drop',
  'mini-game',
  'unused-28',
  'capture-point',
  'aura-generator',
  'dungeon-difficulty',
  'barber-chair',
  'destructible-building',
  'guild-bank',
  'trapdoor'
]

function writeGameObject(evidence: RowEvidence): void {
  const { id, row, link } = evidence
  const type = numeric(row.type)
  if (type === 3 || type === 25) {
    linkLoot(evidence, 'game-object', id, 'loot', 'gameobject_loot_template', row.Data1)
    link('game-object', id, 'lock', 'lock', type === 3 ? row.Data0 : row.Data4)
  }
  if (type === 0 || type === 1) {
    link('game-object', id, 'lock', 'lock', row.Data1)
  }
  if (
    type === 2 ||
    type === 6 ||
    type === 10 ||
    type === 12 ||
    type === 13 ||
    type === 24 ||
    type === 26
  ) {
    link('game-object', id, 'lock', 'lock', row.Data0)
  }
  if (type === 2) {
    link('game-object', id, 'gossip', 'gossip-menu', row.Data3)
  }
  if (type === 9) {
    link('game-object', id, 'page-text', 'page-text', row.Data0)
  }
  if (type === 10) {
    link('game-object', id, 'gossip', 'gossip-menu', row.Data19)
    link('game-object', id, 'spell', 'spell', row.Data10)
    link('game-object', id, 'quest', 'quest', row.Data1)
  }
  if (type === 15) {
    link('game-object', id, 'path', 'taxi-path', row.Data0)
  }
  if (type === 22) {
    link('game-object', id, 'spell', 'spell', row.Data0)
  }
}

export const gameObjectTemplate = entity(
  'game-object',
  'Game object identity, type-specific data and loot table',
  ['entry'],
  {
    names: ['name'],
    summary(row) {
      return {
        objectTypeId: row.type,
        objectType: typeof row.type === 'number' ? objectTypes[row.type] : undefined,
        displayId: row.displayId
      }
    },
    refs: [['displayId', 'game-object-display-info', 'display']],
    write: writeGameObject
  }
)

export const gameObjectOverrideTables = {
  gameobject_template_addon: stagedRow(
    'game-object-template-settings',
    'Game object template faction, flags, money and art kits',
    ['entry'],
    ['game-object', 'entry', 'settings'],
    [['faction', 'faction-template', 'faction-template']]
  ),
  gameobject_overrides: stagedRow(
    'game-object-spawn-settings',
    'Faction and flag overrides for game object spawns',
    ['spawnId'],
    ['game-object-spawn', 'spawnId', 'settings'],
    [['faction', 'faction-template', 'faction-template']]
  )
} satisfies Record<string, TableDefinition>

export const gameObjectAddon = stagedRow(
  'game-object-placement-settings',
  'Parent rotation and invisibility settings for a game object placement',
  ['guid'],
  ['game-object-spawn', 'guid', 'placement-settings']
)
