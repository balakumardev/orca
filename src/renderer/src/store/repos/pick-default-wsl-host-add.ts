import { toast } from 'sonner'
import type { AppState } from '../types'
import { defaultCreationHost } from '@/runtime/hosts/selection/default-creation-host'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { showAddProjectFailure } from './wsl-host-ready-for-add'
import { selectWslHostEnvironmentUnavailableReason } from '@/runtime/hosts/wsl/wsl-host-connect-gate'
import { oneClickAddHost, pickDefaultWslHostFolder } from './pick-default-wsl-host-folder'

/** Adds a project through the OS folder picker on the default creation host. */
export async function addRepoThroughDefaultHostPicker(
  get: () => AppState
): Promise<ReturnType<AppState['addRepoPath']>> {
  // Why: the OS folder picker adds a new project on the default host; there is no row yet.
  const state = get()
  const { settings, runtimeEnvironments } = state
  const target = defaultCreationHost(settings)
  const unavailable = selectWslHostEnvironmentUnavailableReason(state)
  const host = oneClickAddHost(target, settings, runtimeEnvironments, {
    connect: unavailable === null,
    statuses: state.wslHostStatuses
  })
  if (host) {
    // Why: Windows' picker reaches a WSL host's distro; add its Linux path on that host (#63243).
    let picked: Awaited<ReturnType<typeof pickDefaultWslHostFolder>>
    try {
      picked = await pickDefaultWslHostFolder(
        host,
        runtimeEnvironments,
        state.wslHostStatuses[host.environmentId],
        unavailable
      )
    } catch (err) {
      console.error('Failed to add project:', err)
      showAddProjectFailure(readIpcErrorDetail(err) ?? String(err))
      return null
    }
    if (picked.kind === 'picked') {
      return get().addRepoPath(picked.linuxPath, undefined, {
        runtimeEnvironmentId: host.environmentId
      })
    }
    if (picked.kind === 'windows-drive') {
      return get().addRepoPath(picked.windowsPath, undefined, { runtimeEnvironmentId: null })
    }
    if (picked.kind === 'none') {
      return null
    }
  }
  if (target.kind !== 'local') {
    // Why: OS folder pickers return client-local paths; remote environments need an explicit host path (Add Project dialog).
    toast.error(
      translate(
        'auto.store.slices.repos.e649269645',
        'Use Add Project to enter a path on the selected host.'
      )
    )
    return null
  }
  const path = await window.api.repos.pickFolder()
  if (!path) {
    return null
  }
  return get().addRepoPath(path)
}
