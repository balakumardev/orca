import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type {
  SettingsNavIcon,
  SettingsNavSection
} from '@/components/settings/navigation/settings-navigation-types'
import {
  normalizeCmdJPaletteQuery,
  uniqueNormalizedCmdJPaletteKeywords
} from './palette-query-tokens'

export type CmdJSettingsResult = {
  id: string
  kind: 'settings'
  title: string
  description: string
  icon: SettingsNavIcon
  sectionId: string
  targetSectionId?: string
  order: number
  configKeywords: string[]
  /** Keywords of a page's settings that have no row of their own. */
  entryKeywords?: string[]
}

const SETTINGS_ALIASES: Record<string, string[]> = {
  browser: ['browser settings'],
  terminal: ['terminal settings'],
  ssh: ['ssh'],
  shortcuts: ['keyboard shortcuts'],
  appearance: ['theme', 'themes'],
  agents: ['ai agents'],
  'quick-commands': ['quick commands', 'quick command'],
  repo: ['repository settings', 'project settings'],
  integrations: ['gitlab', 'github', 'linear'],
  notifications: ['notification settings'],
  mobile: ['phone'],
  voice: ['dictation'],
  'computer-use': ['computer use'],
  stats: ['usage'],
  privacy: ['telemetry']
}

// Translate at call time; localized users can search the same Settings word displayed on row badges.
function settingsWord(t: Translate = translate): string {
  return t('auto.components.WorktreeJumpPalette.settingsBadge', 'Settings').toLowerCase()
}

function keywordParts(
  section: SettingsNavSection,
  sectionTitles: ReadonlySet<string>,
  t?: Translate
): string[] {
  const baseId = section.id.startsWith('repo-') ? 'repo' : section.id
  const idWords = baseId.replace(/-/g, ' ')
  const paneLevelEntries = section.searchEntries.filter((entry) => !entry.targetSectionId)
  const localized = settingsWord(t)
  // Keep English aliases too; catalog titles may remain English and users can still type English queries.
  const suffixed = [`${section.title} settings`, `${idWords} settings`]
  if (localized !== 'settings') {
    suffixed.push(`${section.title} ${localized}`, `${idWords} ${localized}`, localized)
  }
  return [
    section.id,
    baseId,
    idWords,
    section.title,
    ...suffixed,
    ...(SETTINGS_ALIASES[baseId] ?? []),
    // Grouped page titles ("Skills & MCP"); one a section already has as its title would list every member.
    ...(section.searchKeywords ?? []).filter(
      (keyword) => !sectionTitles.has(normalizeCmdJPaletteQuery(keyword))
    ),
    ...paneLevelEntries.map((entry) => entry.title)
  ]
}

function targetEntryKeywordParts(entryTitle: string, t?: Translate): string[] {
  const localized = settingsWord(t)
  const parts = [entryTitle, `${entryTitle} settings`]
  if (localized !== 'settings') {
    parts.push(`${entryTitle} ${localized}`)
  }
  return parts
}

export function buildCmdJSettingsResults(
  sections: readonly SettingsNavSection[],
  t?: Translate
): CmdJSettingsResult[] {
  const sectionTitles = new Set(sections.map((section) => normalizeCmdJPaletteQuery(section.title)))
  // Every project's page carries the same keywords.
  const normalizedKeywords = new Map<string, string>()
  return sections.flatMap((section, order) => {
    const paneResult: CmdJSettingsResult = {
      id: `settings:${section.id}`,
      kind: 'settings',
      title: section.title,
      description: section.description,
      icon: section.icon,
      sectionId: section.id,
      order,
      configKeywords: uniqueNormalizedCmdJPaletteKeywords(
        keywordParts(section, sectionTitles, t),
        normalizedKeywords
      ),
      entryKeywords: uniqueNormalizedCmdJPaletteKeywords(
        section.searchEntries
          .filter((entry) => !entry.targetSectionId)
          .flatMap((entry) => entry.cmdJKeywords ?? entry.keywords ?? []),
        normalizedKeywords
      )
    }
    const targetedResults = section.searchEntries
      .filter((entry) => entry.targetSectionId)
      .map((entry, entryIndex) => ({
        id: `settings:${section.id}:${entry.targetSectionId}`,
        kind: 'settings' as const,
        title: entry.title,
        description: entry.description ?? section.description,
        icon: section.icon,
        sectionId: section.id,
        targetSectionId: entry.targetSectionId,
        order: order + (entryIndex + 1) / 100,
        configKeywords: uniqueNormalizedCmdJPaletteKeywords(
          [
            ...targetEntryKeywordParts(entry.title, t),
            ...(entry.cmdJKeywords ?? entry.keywords ?? [])
          ],
          normalizedKeywords
        )
      }))

    return [paneResult, ...targetedResults]
  })
}
