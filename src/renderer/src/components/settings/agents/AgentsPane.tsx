import { Plus } from 'lucide-react'
import { useState } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStore } from '@/store/index'
import type { CustomAcpAgentConfig } from '#shared/acp/custom-acp-agents'
import type { CustomCliAgentConfig } from '#shared/agent-launch/custom-cli-agents'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { Button } from '../../ui/button'
import { AcpRegistryAgentDialog } from '../chat/AcpRegistryAgentDialog'
import { CustomAcpAgentDialog } from '../chat/CustomAcpAgentDialog'
import { CustomAcpAgentsRows } from '../chat/CustomAcpAgentsRows'
import { CustomCliAgentDialog } from '../chat/CustomCliAgentDialog'
import { CustomCliAgentsRows } from '../chat/CustomCliAgentsRows'
import { useCustomAcpAgentsController } from '../chat/use-custom-acp-agents'
import { useCustomCliAgentsController } from '../chat/use-custom-cli-agents'
import { CUSTOM_ACP_AGENTS_SECTION_ID, CUSTOM_CLI_AGENTS_SECTION_ID } from './agents-search'
import { ClaudeSubagentNavigationSetting } from './ClaudeSubagentNavigationSetting'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import { useLocalHostRename } from '@/runtime/hosts/display/saved-host-name'
import { translateLocalExecutionHostLabel } from '../../../runtime/hosts/display/execution-host-label'
import { AgentAwakeSetting } from './behavior/AgentAwakeSetting'
import { LidClosedAwakeSetting } from '../../lid-awake/LidClosedAwakeSetting'
import { KeepScreenOnSetting } from './behavior/KeepScreenOnSetting'
import { AgentCacheTimerSection } from './behavior/AgentCacheTimerSection'
import { AgentRuntimeSetting } from './runtime/AgentRuntimeSetting'
import { CodexTerminalServerIsolationSetting } from './runtime/CodexTerminalServerIsolationSetting'
import { CodexHistorySharingSetting } from './behavior/CodexHistorySharingSetting'
import { DeleteAgentHistoryWithWorkspaceSetting } from './behavior/DeleteAgentHistoryWithWorkspaceSetting'
import {
  getAgentGeneratedTabTitlesDescription,
  getAgentGeneratedTabTitlesTitle
} from './behavior/agent-generated-tab-title-copy'
import { AgentStatusHooksSetting } from './behavior/AgentStatusHooksSetting'
import {
  getAgentCliUpdateCheckDescription,
  getAgentCliUpdateCheckSearchKeywords,
  getAgentCliUpdateCheckTitle
} from './behavior/agent-cli-update-check-copy'
import { AgentCliUpdateCheckSetting, MachineUpdates } from './AgentCliUpdateSettings'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { AgentLaunchSettingsSection } from './launch/AgentLaunchSettingsSection'
import {
  AgentPermissionsSetting,
  type AgentPermissionsSettingProps
} from './permissions/AgentPermissionsSetting'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useTranslate } from '@/i18n/use-translate'
import { AgentWorkspaceTrustSetting } from './behavior/AgentWorkspaceTrustSetting'

type AgentSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

type AgentsPaneProps = AgentSettingProps & {
  /** Host whose agent launch settings and detected agents the pane shows. */
  hostScope: SettingsHostScope
  /** Settings > Agents only; the New Workspace composer's Agents dialog leaves out this destructive switch. */
  showDeleteAgentHistory?: boolean
  wslSupportedPlatform?: boolean
  wslAvailable?: boolean
  wslDistros?: string[]
  wslCapabilitiesLoading?: boolean
}

export function AgentsPane({
  settings,
  updateSettings,
  hostScope,
  showDeleteAgentHistory = false,
  wslSupportedPlatform,
  wslAvailable,
  wslDistros,
  wslCapabilitiesLoading
}: AgentsPaneProps): React.JSX.Element {
  const t = useTranslate()
  const localRename = useLocalHostRename()
  const customAcp = useCustomAcpAgentsController({
    settings,
    updateSettings: appStoreActions.updateSettingsOrThrow,
    hostScope
  })
  const customCli = useCustomCliAgentsController({
    settings,
    updateSettings: appStoreActions.updateSettingsOrThrow,
    hostScope
  })
  const [registryOpen, setRegistryOpen] = useState(false)
  const [editingCustomAgent, setEditingCustomAgent] = useState<CustomAcpAgentConfig | null>(null)
  const [editingCustomCli, setEditingCustomCli] = useState<CustomCliAgentConfig | null>(null)
  const allCustomIds = [
    ...customAcp.agents.map((item) => item.id),
    ...customCli.agents.map((item) => item.id)
  ]
  const addAgentAction =
    customAcp.setting.state === 'ready' || customCli.setting.state === 'ready' ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={customAcp.atLimit && customCli.atLimit}
        onClick={() => setRegistryOpen(true)}
      >
        <Plus className="size-3.5" />
        {t('settings.chat.customAcp.addButton', 'Add agent')}
      </Button>
    ) : null

  return (
    <div className="space-y-10">
      <AgentLaunchSettingsSection
        settings={settings}
        updateSettings={updateSettings}
        hostScope={hostScope}
        renderPermissions={renderAgentPermissions}
        catalogSlots={{
          installedExtraCount: customAcp.agents.length + customCli.agents.length,
          installedAction: addAgentAction,
          installedFooter: (
            <>
              <CustomAcpAgentsRows
                embedded
                id={CUSTOM_ACP_AGENTS_SECTION_ID}
                controller={customAcp}
                onEdit={setEditingCustomAgent}
              />
              <CustomCliAgentsRows
                embedded
                id={CUSTOM_CLI_AGENTS_SECTION_ID}
                controller={customCli}
                onEdit={setEditingCustomCli}
              />
            </>
          )
        }}
      />
      <AcpRegistryAgentDialog
        open={registryOpen}
        onOpenChange={setRegistryOpen}
        target={customAcp.target}
        hostLabel={customAcp.hostLabel}
        configuredAgents={customAcp.agents}
        configuredCliAgents={customCli.agents}
        acpAtLimit={customAcp.atLimit}
        cliAtLimit={customCli.atLimit}
        onSaveAgent={customAcp.saveAgent}
        onSaveCliAgent={customCli.saveAgent}
        onManageAgent={setEditingCustomAgent}
      />
      <CustomAcpAgentDialog
        open={editingCustomAgent !== null}
        onOpenChange={(next) => {
          if (!next) {
            setEditingCustomAgent(null)
          }
        }}
        initial={editingCustomAgent}
        existingIds={allCustomIds}
        target={customAcp.target}
        onSave={customAcp.saveAgent}
      />
      <CustomCliAgentDialog
        open={editingCustomCli !== null}
        onOpenChange={(next) => {
          if (!next) {
            setEditingCustomCli(null)
          }
        }}
        initial={editingCustomCli}
        existingIds={allCustomIds}
        target={customCli.target}
        onSave={customCli.saveAgent}
      />
      <SettingsGroup>
        <SearchableSetting
          className="@container"
          title={getAgentCliUpdateCheckTitle(t)}
          description={getAgentCliUpdateCheckDescription(t)}
          keywords={getAgentCliUpdateCheckSearchKeywords()}
        >
          {isPairedWebClientWindow() ? (
            <AgentCliUpdateCheckSetting settings={settings} />
          ) : (
            <MachineUpdates settings={settings} hostScope={hostScope} />
          )}
        </SearchableSetting>
      </SettingsGroup>
      <SettingsGroup>
        <CodexHistorySharingSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
        />
        {!isPairedWebClientWindow() ? (
          <CodexTerminalServerIsolationSetting
            settings={settings}
            updateSettings={updateSettings}
            hostScope={hostScope}
          />
        ) : null}
        {showDeleteAgentHistory && !isPairedWebClientWindow() ? (
          <DeleteAgentHistoryWithWorkspaceSetting settings={settings} hostScope={hostScope} />
        ) : null}
      </SettingsGroup>
      <SettingsGroup title={localRename ?? translateLocalExecutionHostLabel()}>
        <AgentRuntimeSetting
          settings={settings}
          updateSettings={updateSettings}
          refresh={() =>
            useAppStore
              .getState()
              .refreshDetectedAgents(undefined, { wakeWslDistro: true, userInitiated: true })
          }
          wslSupportedPlatform={wslSupportedPlatform}
          wslAvailable={wslAvailable}
          wslDistros={wslDistros}
          wslCapabilitiesLoading={wslCapabilitiesLoading}
        />
        <AgentStatusHooksSetting settings={settings} updateSettings={updateSettings} />
        <ClaudeSubagentNavigationSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
        />
        {!isPairedWebClientWindow() ? (
          <AgentWorkspaceTrustSetting settings={settings} updateSettings={updateSettings} />
        ) : null}
        <AgentGeneratedTabTitlesSetting settings={settings} updateSettings={updateSettings} />
        {!isPairedWebClientWindow() ? (
          <>
            <AgentAwakeSetting settings={settings} updateSettings={updateSettings} />
            <KeepScreenOnSetting settings={settings} updateSettings={updateSettings} />
          </>
        ) : null}
        {!isPairedWebClientWindow() ? <LidClosedAwakeSetting /> : null}
      </SettingsGroup>
      <AgentCacheTimerSection settings={settings} updateSettings={updateSettings} />
    </div>
  )
}

function renderAgentPermissions(props: AgentPermissionsSettingProps): React.ReactNode {
  return <AgentPermissionsSetting {...props} />
}

function AgentGeneratedTabTitlesSetting({ settings, updateSettings }: AgentSettingProps) {
  const t = useTranslate()
  const enabled = settings.tabAutoGenerateTitle === true
  return (
    <SettingsSwitchRow
      label={getAgentGeneratedTabTitlesTitle(t)}
      description={getAgentGeneratedTabTitlesDescription(t)}
      checked={enabled}
      onChange={() => updateSettings({ tabAutoGenerateTitle: !enabled })}
      ariaLabel={getAgentGeneratedTabTitlesTitle(t)}
    />
  )
}
