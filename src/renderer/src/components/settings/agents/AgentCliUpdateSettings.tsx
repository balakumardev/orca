import { useConsentFleet } from './agent-cli-consent-fleet'
import { BulkCliConsent } from './BulkCliConsent'
import { Lock } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { appStoreActions } from '@/store/actions'
import {
  getOrcaCloudTeamCapabilities,
  managesUpdates
} from '#shared/orca-profiles/orca-cloud-team-policy'
import { effectiveAgentCliUpdateMode, agentCliPolicy } from '#shared/updater/agent-cli-update-mode'
import type { AgentCliUpdateMode } from '#shared/updater/automatic-update-mode'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentCliUpdateCheckTitle } from './behavior/agent-cli-update-check-copy'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import type { GlobalSettings } from '#shared/settings/global-settings-types'

export function MachineUpdates({
  settings,
  hostScope
}: {
  settings: GlobalSettings
  hostScope: SettingsHostScope
}) {
  const fleet = useConsentFleet(hostScope)
  return <AgentCliUpdateCheckSetting settings={settings} fleet={fleet} />
}

export function AgentCliUpdateCheckSetting({
  settings,
  fleet
}: {
  settings: GlobalSettings
  fleet?: ReturnType<typeof useConsentFleet>
}) {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const paired = !fleet
  const host = fleet?.current
  const consent = host?.skip ? undefined : host?.consent
  const webPolicy = useAppStoreKey('orcaProfileAuthStatus', (orcaProfileAuthStatus) =>
    agentCliPolicy(orcaProfileAuthStatus)
  )
  const webVeto = useAppStoreKey('orcaProfileAuthStatus', (orcaProfileAuthStatus) =>
    managesUpdates(getOrcaCloudTeamCapabilities(orcaProfileAuthStatus)?.teamPolicy)
  )
  const policy = fleet ? (consent?.policy ?? 'member') : webPolicy
  const veto = fleet ? consent?.canAuto === false : webVeto
  const locked = policy !== 'member'
  const title = getAgentCliUpdateCheckTitle(t)
  const mode = fleet
    ? (consent?.effective ?? 'remind')
    : effectiveAgentCliUpdateMode(settings, policy)
  const unavailable =
    fleet && !consent
      ? !host || host.skip === 'offline'
        ? t('agentCliUpdate.offline', 'Offline')
        : host.skip === 'older'
          ? t('agentCliUpdate.older', 'Update server to change')
          : consent === null
            ? fleet.multiple && t('agentCliUpdate.unconfirmed', 'Unconfirmed')
            : t('agentCliUpdate.loading', 'Loading…')
      : null
  const description = locked ? (
    <span className="inline-flex items-center gap-1">
      <Lock aria-hidden className="size-3" />
      {policy === 'pending'
        ? t('agentCliUpdate.waiting', 'Waiting for team policy')
        : t('agentCliUpdate.managed', 'Managed by your team')}
    </span>
  ) : veto ? (
    host ? (
      t('agentCliUpdate.veto', 'Auto-update unavailable on {{host}}', { host: host.name })
    ) : (
      t('agentCliUpdate.policy', 'Your team manages updates')
    )
  ) : mode === 'off' ? (
    t('agentCliUpdate.offHelp', 'Orca won’t check for CLI updates')
  ) : mode === 'auto' && !paired ? (
    t('agentCliUpdate.automaticHelp', 'Update supported CLIs between sessions')
  ) : (
    t('agentCliUpdate.remindHelp', 'Show update reminders')
  )
  const labels = {
    off: t('settings.automaticUpdates.modeOff', 'Off'),
    remind: t('agentCliUpdate.remind', 'Update reminder'),
    auto: t('agentCliUpdate.auto', 'Auto-update')
  }
  const modes: AgentCliUpdateMode[] =
    paired && !locked ? ['off', 'remind'] : ['off', 'remind', 'auto']
  const select = async (next: AgentCliUpdateMode) => {
    if (fleet) {
      if (host && consent) {
        fleet.save(next, [host])
      }
      return
    }
    if (locked || agentCliPolicy(useAppStore.getState().orcaProfileAuthStatus) !== 'member') {
      return
    }
    setSaving(true)
    try {
      await appStoreActions.updateSettingsOrThrow({ checkAgentCliUpdates: next !== 'off' })
    } catch {
      toast.error(t('settings.automaticUpdates.saveFailed', 'Could not save automatic updates.'))
    }
    setSaving(false)
  }
  return (
    <>
      <SettingsRow
        className="@max-sm:[&>div:last-child]:w-full @max-sm:[&_[role=radiogroup]]:w-full @max-sm:[&_[role=radio]]:w-full"
        label={title}
        description={unavailable ?? description}
        control={
          <SettingsSegmentedControl<AgentCliUpdateMode>
            size="sm"
            wrap
            ariaLabel={title}
            value={paired && !locked && mode === 'auto' ? 'remind' : mode}
            onChange={select}
            options={modes.map((value) => ({
              value,
              label: labels[value],
              disabled:
                locked ||
                saving ||
                (!!fleet && (!consent || fleet.saving)) ||
                (value === 'auto' && veto)
            }))}
          />
        }
      />
      {fleet && <BulkCliConsent fleet={fleet} labels={labels} />}
    </>
  )
}
