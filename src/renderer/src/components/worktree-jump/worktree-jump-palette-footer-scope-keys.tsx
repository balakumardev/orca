import { hasPaletteFilterChoices } from '@/components/cmd-j/palette-filter-options'
import { useTranslate } from '@/i18n/use-translate'
import { FooterKeyHint } from '@/components/ui/footer-key-hint'
import type { WorktreeJumpPaletteController } from './use-worktree-jump-palette-controller'

/** Footer keys for the bot-only scope or the workspace filter and @ bot hints. */
export function WorktreeJumpPaletteFooterScopeKeys({
  controller
}: {
  controller: WorktreeJumpPaletteController
}): React.JSX.Element {
  const t = useTranslate()
  const { scoped, botsEnabled } = controller.botScope
  return scoped ? (
    <span className="inline-flex items-center gap-[3px] whitespace-nowrap">
      <FooterKeyHint compact>⌫</FooterKeyHint>
      <span>{t('bots.palette.showEverything', 'Show everything')}</span>
    </span>
  ) : (
    <>
      {hasPaletteFilterChoices(controller.filterModel) ? (
        <span className="inline-flex items-center gap-[3px] whitespace-nowrap">
          <FooterKeyHint compact>{t('worktreeJumpPalette.filter.tabKey', 'Tab')}</FooterKeyHint>
          <span>{t('worktreeJumpPalette.filter.label', 'Filter')}</span>
        </span>
      ) : null}
      {botsEnabled ? (
        <span className="inline-flex items-center gap-[3px] whitespace-nowrap">
          <FooterKeyHint compact>@</FooterKeyHint>
          <span>{t('bots.palette.footerBots', 'Bots')}</span>
        </span>
      ) : null}
    </>
  )
}
