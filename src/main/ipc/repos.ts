import { broadcastWhenWslDistroRunning } from './preflight/preflight-wsl-refusal-retry'
import type { BrowserWindow } from 'electron'
import { ipcMain } from 'electron'
import type { Store } from '../persistence/loading-store/store'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'
import { registerFolderSearchHandlers } from './repos/folder-search-handlers'
import { registerProjectTodosHandlers } from './repos/project-todos-handlers'
import { registerProjectAgentAccountsHandlers } from './project-agent-accounts-handlers'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BACKEND_CATALOG_IPC_INVOKE_CHANNELS } from '../../shared/backend/backend-runtime-contract'
import { registerCatalogHandlers } from '../backend/backend-catalog-ipc-registration'

const REPO_FOLDER_PICKER_CHANNELS = [
  'repos:pickFolder',
  'repos:pickFolders',
  'repos:pickDirectory'
] as const

export function registerRepoHandlers(
  mainWindow: BrowserWindow,
  store: Store,
  runtime: OrcaRuntimeService
): void {
  // macOS window recreation re-registers these handlers.
  for (const channel of [...BACKEND_CATALOG_IPC_INVOKE_CHANNELS, ...REPO_FOLDER_PICKER_CHANNELS]) {
    ipcMain.removeHandler(channel)
  }
  ipcMain.removeHandler('folderSearch:list')
  ipcMain.removeHandler('folderSearch:resolve')
  ipcMain.removeHandler('projectTodos:list')
  ipcMain.removeHandler('projectTodos:save')
  registerCatalogHandlers(
    mainWindow,
    store,
    runtime,
    ipcMain,
    registerLazyIpcHandleGroup,
    broadcastWhenWslDistroRunning
  )
  registerLazyIpcHandleGroup(REPO_FOLDER_PICKER_CHANNELS, async (ipc) => {
    const { registerRepoFolderPickerHandlers, newestLocalProjectParent } =
      await import('./repos/repo-folder-picker-handlers')
    registerRepoFolderPickerHandlers(
      () => mainWindow,
      () => newestLocalProjectParent(store.getRepos()),
      ipc
    )
  })
  // Fork handlers: registered eagerly, they are cheap and their channels have no lazy group.
  registerFolderSearchHandlers(store)
  registerProjectTodosHandlers()
  registerProjectAgentAccountsHandlers(store)
}
