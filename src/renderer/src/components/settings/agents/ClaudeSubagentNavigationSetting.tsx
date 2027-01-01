import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { CircleHelp, Info } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import {
  getClaudeSubagentNavigationTitle,
  getClaudeSubagentNavigationDescription,
  getClaudeSubagentNavigationHelpLabel,
  getClaudeSubagentNavigationHelpTooltip,
  getClaudeSubagentNavigationPolicyTitle,
  getClaudeSubagentNavigationPolicyBody
} from './behavior/claude-subagent-navigation-copy'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { useTranslate } from '@/i18n/use-translate'

type AgentSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  hostScope: SettingsHostScope
}

export function ClaudeSubagentNavigationSetting({
  settings,
  updateSettings,
  hostScope
}: AgentSettingProps & { hostScope: SettingsHostScope }): React.JSX.Element {
  const t = useTranslate()
  const [policyBlocked, setPolicyBlocked] = useState(false)
  const targetKind = hostScope.target.kind
  const targetEnvironmentId =
    hostScope.target.kind === 'environment' ? hostScope.target.environmentId : undefined
  const hostAvailable = hostScope.available
  const configuredClaudeDir = settings.agentDefaultEnv?.claude?.CLAUDE_CONFIG_DIR

  useEffect(() => {
    setPolicyBlocked(false)
    if (!hostAvailable) {
      return
    }
    const target =
      targetKind === 'environment' && targetEnvironmentId
        ? ({ kind: 'environment', environmentId: targetEnvironmentId } as const)
        : ({ kind: 'local' } as const)
    let active = true
    void callRuntimeRpc<RpcResultByMethod['agentHooks.getClaudeSideloadPolicy']>(
      target,
      'agentHooks.getClaudeSideloadPolicy',
      null
    )
      .then((result) => {
        if (active) {
          setPolicyBlocked(result.blocked === true)
        }
      })
      .catch(() => {
        if (active) {
          setPolicyBlocked(false)
        }
      })
    return () => {
      active = false
    }
  }, [targetKind, targetEnvironmentId, hostAvailable, configuredClaudeDir])

  const title = getClaudeSubagentNavigationTitle(t)
  return (
    <SettingsSwitchRow
      label={title}
      description={getClaudeSubagentNavigationDescription(t)}
      labelAccessory={
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={getClaudeSubagentNavigationHelpLabel(t)}
              className="grid size-4 place-items-center rounded text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <CircleHelp className="size-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6} className="max-w-xs">
            {getClaudeSubagentNavigationHelpTooltip(t)}
          </TooltipContent>
        </Tooltip>
      }
      note={
        policyBlocked ? (
          <div
            role="note"
            className="mt-2.5 flex w-fit max-w-full items-start gap-2 rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground"
          >
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <strong className="font-medium text-foreground">
                {getClaudeSubagentNavigationPolicyTitle(t)}
              </strong>{' '}
              {getClaudeSubagentNavigationPolicyBody(t)}
            </span>
          </div>
        ) : null
      }
      checked={settings.claudeSubagentNavigationEnabled !== false}
      onChange={() =>
        updateSettings({
          claudeSubagentNavigationEnabled: settings.claudeSubagentNavigationEnabled === false
        })
      }
      ariaLabel={title}
    />
  )
}
