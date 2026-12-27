import type { ClientReadableSettings } from '../client/settings/client-readable-settings'
import type { Store } from '../../persistence/loading-store/store'
import type { StoreParts } from '../../persistence/loading-store/store-parts'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { HostOwnedSettings } from '../../../shared/settings/host-owned-settings'
import type { RuntimeStoreSettings } from './runtime-store-settings'

type StorePart<Name extends keyof StoreParts> = Pick<StoreParts[Name], keyof StoreParts[Name]>

export type RuntimeStoreParts = {
  preferences?: Pick<StoreParts['preferences'], 'getBrowserDefaultUrl'>
  sessionSnapshots: StorePart<'sessionSnapshots'>
  ptyBindings?: Partial<StorePart<'ptyBindings'>>
  remoteLayoutSnapshots?: Partial<StorePart<'remoteLayoutSnapshots'>>
  sessions?: Partial<StorePart<'sessions'>>
  orcadCatalogImports?: Partial<StorePart<'orcadCatalogImports'>>
  orcadBlobInstalls?: Partial<StorePart<'orcadBlobInstalls'>>
  orcadStayedTabs?: Partial<StorePart<'orcadStayedTabs'>>
  layoutCommands?: Partial<StorePart<'layoutCommands'>>
  sparsePresets: StorePart<'sparsePresets'>
  bots?: Partial<StorePart<'bots'>>
  metadata: StorePart<'metadata'>
  projects: StorePart<'projects'>
  mobileTabSelections?: Partial<StorePart<'mobileTabSelections'>>
}

export type RuntimeStore = {
  parts: RuntimeStoreParts
  getRepos: Store['getRepos']
  getSshTargets?: Store['getSshTargets']
  getSshTarget?: Store['getSshTarget']
  getRepo: Store['getRepo']
  getRepoForHost: Store['getRepoForHost']
  getRepoRegistrations: Store['getRepoRegistrations']
  addRepo: Store['addRepo']
  updateRepo: Store['updateRepo']
  addRetiredWorktreeName: Store['addRetiredWorktreeName']
  mergeRetiredWorktreeNames: Store['mergeRetiredWorktreeNames']
  getRetiredWorktreeNameRegistry: Store['getRetiredWorktreeNameRegistry']
  getRetiredWorktreeNameRegistryForNamespace: Store['getRetiredWorktreeNameRegistryForNamespace']
  getProjects: Store['getProjects']
  updateProject: Store['updateProject']
  getProjectHostSetups: Store['getProjectHostSetups']
  createProjectHostSetup: Store['createProjectHostSetup']
  updateProjectHostSetup: Store['updateProjectHostSetup']
  deleteProjectHostSetup: Store['deleteProjectHostSetup']
  getProjectGroups: Store['getProjectGroups']
  createProjectGroup: Store['createProjectGroup']
  updateProjectGroup: Store['updateProjectGroup']
  updateProjectGroups: Store['updateProjectGroups']
  setProjectGroupParents: Store['setProjectGroupParents']
  deleteProjectGroup: Store['deleteProjectGroup']
  moveProjectToGroup: Store['moveProjectToGroup']
  getProjectGroup: Store['getProjectGroup']
  getFolderWorkspace: Store['getFolderWorkspace']
  getFolderWorkspaces: Store['getFolderWorkspaces']
  createFolderWorkspace: Store['createFolderWorkspace']
  updateFolderWorkspace: Store['updateFolderWorkspace']
  removeFolderWorkspace: Store['removeFolderWorkspace']
  removeProjectForHost: Store['removeProjectForHost']
  reorderRepos: Store['reorderRepos']
  getAllWorktreeMeta: Store['getAllWorktreeMeta']
  getWorkspaceMetadataCursor: Store['getWorkspaceMetadataCursor']
  getAllWorktreeMetaForHost: Store['getAllWorktreeMetaForHost']
  listAllWorktreeMetaEntries: Store['listAllWorktreeMetaEntries']
  captureNativeLocalWorktreeMetadataScanExpectation: Store['captureNativeLocalWorktreeMetadataScanExpectation']
  pruneSessionlessMissingLocalWorktreeMetadataForRepo: Store['pruneSessionlessMissingLocalWorktreeMetadataForRepo']
  getProfileStorageDirectory: Store['getProfileStorageDirectory']
  getWorktreeMeta: Store['getWorktreeMeta']
  setWorktreeMeta: Store['setWorktreeMeta']
  setWorktreeMetaBatch: Store['setWorktreeMetaBatch']
  getWorktreeMetaForHost: Store['getWorktreeMetaForHost']
  peekWorktreeMetaForHost: Store['peekWorktreeMetaForHost']
  removeWorktreeMeta: Store['removeWorktreeMeta']
  removeUnhostedWorktreeMeta: Store['removeUnhostedWorktreeMeta']
  adoptWorktreeIdentity: Store['adoptWorktreeIdentity']
  getWorktreeLineage: Store['getWorktreeLineage']
  getAllWorktreeLineage: Store['getAllWorktreeLineage']
  setWorktreeLineage: Store['setWorktreeLineage']
  removeWorktreeLineage: Store['removeWorktreeLineage']
  getWorkspaceLineage: Store['getWorkspaceLineage']
  getAllWorkspaceLineage: Store['getAllWorkspaceLineage']
  setWorkspaceLineage: Store['setWorkspaceLineage']
  removeWorkspaceLineage: Store['removeWorkspaceLineage']
  setFolderParentLineage: Store['setFolderParentLineage']
  getCrossStoreWorkspaceLineage: Store['getCrossStoreWorkspaceLineage']
  getAllCrossStoreWorkspaceLineage: Store['getAllCrossStoreWorkspaceLineage']
  setCrossStoreWorkspaceLineage: Store['setCrossStoreWorkspaceLineage']
  removeCrossStoreWorkspaceLineage: Store['removeCrossStoreWorkspaceLineage']
  getGitHubCache: Store['getGitHubCache']
  setGitHubCache: Store['setGitHubCache']
  onGitHubCacheWritten: Store['onGitHubCacheWritten']
  getWorkspaceSession: Store['getWorkspaceSession']
  getWorkspaceSessionHostIds: Store['getWorkspaceSessionHostIds']
  getAllWorkspaceSessionPartitionIds: Store['getAllWorkspaceSessionPartitionIds']
  onWorkspaceSessionWritten: Store['onWorkspaceSessionWritten']
  onWorkspaceSessionOperationEnded: Store['onWorkspaceSessionOperationEnded']
  onStateWritten?: Store['onStateWritten']
  onWorktreeMetaWritten: Store['onWorktreeMetaWritten']
  runDurableMutation: Store['runDurableMutation']
  flushPendingOrThrowAsync: Store['flushPendingOrThrowAsync']
  getPtyBindingGeneration?: Store['getPtyBindingGeneration']
  getPtyBindingGenerations?: Store['getPtyBindingGenerations']
  getPtyBindingGenerationVersion?: Store['getPtyBindingGenerationVersion']
  getHeldLayouts?: Store['getHeldLayouts']
  applyLayoutCommand?: Store['applyLayoutCommand']
  getSshRemotePtyLeases?: Store['getSshRemotePtyLeases']
  getUI?: Store['getUI']
  getActivityMarkRecords?: Store['getActivityMarkRecords']
  onUIChanged?: Store['onUIChanged']
  updateUI?: Store['updateUI']
  recordFeatureInteraction?: Store['recordFeatureInteraction']
  listAutomations: Store['listAutomations']
  listAutomationsForScope: Store['listAutomationsForScope']
  assertAutomationOwnerFence: Store['assertAutomationOwnerFence']
  automationOwnerPrecondition: Store['automationOwnerPrecondition']
  automationChangeSelector: Store['automationChangeSelector']
  getAutomationRunsSnapshot: Store['getAutomationRunsSnapshot']
  listAutomationRuns: Store['listAutomationRuns']
  isAutomationStorageUnverified: Store['isAutomationStorageUnverified']
  listAutomationRunsByAutomation: Store['listAutomationRunsByAutomation']
  listAutomationRunsPage: Store['listAutomationRunsPage']
  createAutomation: Store['createAutomation']
  updateAutomation: Store['updateAutomation']
  updateAutomations: Store['updateAutomations']
  deleteAutomation: Store['deleteAutomation']
  getBots?: Store['getBots']
  getBotsIncludingPending?: Store['getBotsIncludingPending']
  saveBot?: Store['saveBot']
  removeBot?: Store['removeBot']
  saveBotOfferDraft?: Store['saveBotOfferDraft']
  removeSparsePreset?: StoreParts['sparsePresets']['removeSparsePreset']
  getMobileClientTabSelections?: StoreParts['mobileTabSelections']['getMobileClientTabSelections']
  setMobileClientTabSelections?: StoreParts['mobileTabSelections']['setMobileClientTabSelections']
  getSettings(): RuntimeStoreSettings &
    Partial<HostOwnedSettings> &
    Partial<ClientReadableSettings> &
    Partial<Pick<GlobalSettings, 'terminalInlineImages'>> &
    Pick<GlobalSettings, 'nativeChatCiResultLines' | 'nativeChatPromptSuggestions'>
  updateSettings?: (
    updates: Partial<GlobalSettings>,
    options?: { notifyListeners?: boolean; originWebContentsId?: number }
  ) => unknown
  updateSettingsAndFlush?: Store['updateSettingsAndFlush']
  isWritesFrozen?: Store['isWritesFrozen']
  onSettingsChanged?: Store['onSettingsChanged']
}
