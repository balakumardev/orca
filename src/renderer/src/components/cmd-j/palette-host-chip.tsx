import type React from 'react'
import { Laptop, Server, ServerOff } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { dashboardHostTooltipLabel } from '@/components/dashboard/board/DashboardHostBadge'
import {
  useWslHostDistro,
  WslHostMark,
  wslHostRunsOnLabel
} from '@/components/wsl-host-mark/WslHostMark'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  isRuntimeOwnedSshTargetId,
  parseExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getPaletteHostKind } from './palette-host-kind'
import type { PaletteHostBadge } from './palette-host-badge'

// Local is the unmarked default, so it stays an icon; only another machine spells its name.
// Fork hue for "lives on another machine"; kind hues avoid it (see palette-kind-tones.ts).
const REMOTE_CHIP = 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-200'
const REMOTE_ICON = 'text-sky-600 dark:text-sky-400'
const LOCAL_CHIP = 'border-border/60 bg-background text-muted-foreground/88'

/** Where a row lives: an icon (and the host name) that is muted for this computer and sky for another machine. */
export function PaletteHostBadgeChip({
  badge,
  iconOnly = false
}: {
  badge: PaletteHostBadge | null
  /** The bare icon, for a row that has no room for the name. */
  iconOnly?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const wslDistro = useWslHostDistro(badge?.hostId)
  const sshTargetId = (() => {
    const parsed = parseExecutionHostId(badge?.hostId)
    return parsed?.kind === 'ssh' && !isRuntimeOwnedSshTargetId(parsed.targetId)
      ? parsed.targetId
      : null
  })()
  const sshDisconnected = useAppStore(
    (state) =>
      sshTargetId !== null &&
      (state.sshConnectionStates.get(sshTargetId)?.status ?? 'disconnected') !== 'connected'
  )
  if (!badge) {
    return null
  }
  const kind = getPaletteHostKind(badge.hostId, wslDistro)
  const hostLabelText = t(
    'auto.components.WorktreeJumpPalette.paletteHostBadge',
    'Host: {{value0}}',
    {
      value0: badge.label
    }
  )
  const tooltip =
    kind === 'wsl' && wslDistro
      ? wslHostRunsOnLabel(wslDistro, t)
      : sshDisconnected
        ? t('auto.components.WorktreeJumpPalette.63c2be1914', 'SSH disconnected')
        : kind === 'local'
          ? hostLabelText
          : (dashboardHostTooltipLabel(
              {
                hostKind: kind === 'ssh' ? 'ssh' : 'remote',
                executionHostId: badge.hostId,
                hostLabel: badge.label
              },
              t
            ) ?? hostLabelText)
  const Icon = sshDisconnected ? ServerOff : kind === 'local' ? Laptop : Server
  const iconClass = sshDisconnected
    ? 'text-destructive'
    : kind === 'local'
      ? undefined
      : REMOTE_ICON

  const body =
    kind === 'wsl' && wslDistro ? (
      <span className="inline-flex shrink-0 items-center">
        <WslHostMark distro={wslDistro} withTooltip={false} className={REMOTE_ICON} />
      </span>
    ) : iconOnly ? (
      <span aria-label={tooltip} className="inline-flex shrink-0 items-center">
        <Icon className={cn('size-3.5', iconClass ?? 'text-muted-foreground')} aria-hidden="true" />
      </span>
    ) : kind === 'local' ? (
      <span
        aria-label={hostLabelText}
        className={cn(
          'inline-flex size-[18px] shrink-0 items-center justify-center rounded-[6px] border',
          LOCAL_CHIP
        )}
      >
        <Icon className="size-2.5" aria-hidden="true" />
      </span>
    ) : (
      <span
        aria-label={hostLabelText}
        className={cn(
          'inline-flex max-w-[140px] items-center gap-1 rounded-[6px] border px-1.5 py-px text-[9px] font-medium leading-normal',
          REMOTE_CHIP,
          sshDisconnected && 'border-destructive/40'
        )}
      >
        <Icon className={cn('size-2.5 shrink-0', iconClass)} aria-hidden="true" />
        <span className="truncate">{badge.label}</span>
      </span>
    )
  return (
    <Tooltip>
      <TooltipTrigger asChild>{body}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
