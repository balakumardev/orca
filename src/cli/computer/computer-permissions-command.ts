import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { computerUsePermissionNextStep } from '../../shared/computer/computer-use-permission-guidance'
import type {
  ComputerUsePermissionStatusResult,
  ComputerUseScreenCaptureSubject
} from '../../shared/computer/computer-use-permissions-types'
import {
  COMPUTER_ERROR_CODES,
  COMPUTER_SCREEN_LOCKED_MESSAGE
} from '../../shared/computer/computer-use-runtime-types'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'

type PermissionsReport = {
  platform: NodeJS.Platform
  helperAppPath: string | null
  openedSettings: boolean
  launchedHelper: boolean
  launchQueued?: boolean
  permissions?: { id: string; status: string }[]
  nextStep?: string | null
  screenCaptureSubject?: ComputerUseScreenCaptureSubject
}

// Without --id this only reads: setup replaces the helper window over the user's work, so only an explicit id opens it.
export const runComputerPermissions: CommandHandler = async ({ flags, client, json }) => {
  const id = getComputerPermissionSetupId(flags)
  const response = id
    ? await client.call<PermissionsReport>('computer.permissions', { id, skipGranted: true })
    : await readComputerPermissions(client)
  printResult(response, json, formatComputerPermissions)
}

async function readComputerPermissions(
  client: HandlerContext['client']
): Promise<RuntimeRpcSuccess<PermissionsReport>> {
  let response: RuntimeRpcSuccess<ComputerUsePermissionStatusResult>
  try {
    response = await client.call<ComputerUsePermissionStatusResult>(
      'computer.permissionsStatus',
      {}
    )
  } catch (error) {
    // Falling back to `computer.permissions` here would open the window this path promises not to.
    if (error instanceof RuntimeClientError && error.code === 'method_not_found') {
      throw new RuntimeClientError(
        'unsupported_capability',
        'This Orca host cannot report computer-use permissions without opening setup; update Orca, or pass --id accessibility|screenshots to open the setup window.'
      )
    }
    throw error
  }
  const status = response.result
  if (status.helperUnavailableReason) {
    throw new RuntimeClientError('accessibility_error', status.helperUnavailableReason)
  }
  // Behind the lock screen macOS reports Accessibility as untrusted, so the answer says nothing.
  if (status.sessionLocked) {
    throw new RuntimeClientError(COMPUTER_ERROR_CODES.screen_locked, COMPUTER_SCREEN_LOCKED_MESSAGE)
  }
  return {
    ...response,
    result: {
      platform: status.platform,
      helperAppPath: status.helperAppPath,
      openedSettings: false,
      launchedHelper: false,
      permissions: status.permissions,
      nextStep:
        status.platform === 'darwin'
          ? computerUsePermissionNextStep(status.permissions, status.screenCaptureSubject)
          : null,
      ...(status.screenCaptureSubject ? { screenCaptureSubject: status.screenCaptureSubject } : {})
    }
  }
}

function getComputerPermissionSetupId(
  flags: Map<string, string | boolean>
): 'accessibility' | 'screenshots' | undefined {
  const id = getOptionalStringFlag(flags, 'id')
  if (id === undefined || id === 'accessibility' || id === 'screenshots') {
    return id
  }
  throw new RuntimeClientError('invalid_argument', '--id must be "accessibility" or "screenshots"')
}

function formatComputerPermissions(value: PermissionsReport): string {
  if (value.platform !== 'darwin') {
    return 'Computer-use permission setup is only required on macOS.'
  }
  return [
    permissionSetupHeadline(value),
    `Helper app: ${value.helperAppPath}`,
    `Permissions: ${value.permissions?.map((permission) => `${permission.id}=${permission.status}`).join(', ') ?? 'unknown'}`,
    value.nextStep ? `Next: ${value.nextStep}` : 'Computer Use permissions are already granted.',
    value.launchedHelper
      ? 'Use the Allow buttons. Accessibility: drag "Orca Computer Use" into the list. Screen Recording: add "Orca" and "Orca Computer Use"; if it stays off, remove their entries first.'
      : null,
    value.nextStep && !value.launchedHelper
      ? 'To open the setup window, run `orca computer permissions --id <accessibility|screenshots>`.'
      : null
  ]
    .filter((line) => line !== null)
    .join('\n')
}

function permissionSetupHeadline(result: PermissionsReport): string {
  if (result.launchQueued) {
    return 'Queued Orca Computer Use permission setup; a newer request or a reset may replace it.'
  }
  return result.launchedHelper
    ? 'Opened Orca Computer Use permission setup.'
    : 'Computer Use permissions checked.'
}
