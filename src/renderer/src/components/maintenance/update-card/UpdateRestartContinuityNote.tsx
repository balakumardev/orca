import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import type { RemoteServerUpdateRestartImpact } from '#shared/remote-runtime/host-catalog/remote-server-update'

function interruptedSessionCount(impact: RemoteServerUpdateRestartImpact | null): number {
  if (!impact) {
    return 0
  }
  return (
    impact.chats.length + impact.terminalPtyIds.length + (impact.plainSshTerminals?.length ?? 0)
  )
}

/**
 * Always shown on restart-to-update prompts so the user knows daemon-backed agents survive
 * and reappear automatically, and sees an honest count when any non-daemon session will stop.
 */
export function UpdateRestartContinuityNote({
  className
}: {
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [impact, setImpact] = useState<RemoteServerUpdateRestartImpact | null>(null)

  useEffect(() => {
    const readImpact = window.api?.updater?.getRestartImpact
    if (typeof readImpact !== 'function') {
      return
    }
    let cancelled = false
    void readImpact()
      .then((result) => {
        if (!cancelled && result) {
          setImpact(result)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const interrupted = interruptedSessionCount(impact)
  const isWindows = isWindowsUserAgent()
  const copy =
    interrupted > 0
      ? isWindows
        ? t(
            'updates.restartContinuity.windowsWithStops',
            'Daemon terminal sessions stay alive and reappear automatically. {{count}} other session(s) will stop on restart.',
            { count: interrupted }
          )
        : t(
            'updates.restartContinuity.withStops',
            'Daemon terminal agents stay alive and reappear automatically. {{count}} other session(s) will stop on restart.',
            { count: interrupted }
          )
      : isWindows
        ? t(
            'updates.restartContinuity.windows',
            'Running terminal sessions stay alive through the restart and reappear automatically.'
          )
        : t(
            'updates.restartContinuity.default',
            'Running agents and terminal sessions stay alive through the restart and reappear automatically.'
          )

  return <p className={cn('text-xs text-muted-foreground', className)}>{copy}</p>
}
