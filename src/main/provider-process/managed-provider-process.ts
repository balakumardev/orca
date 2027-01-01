import { readProviderDetachedJobs } from './provider-detached-jobs'
import {
  awaitProviderChildSpawn,
  directOwnerUnreaped,
  ignoreProviderTransportError
} from './provider-child'
import { ProviderStderrTail, STDERR_TAIL_MAX_CHARS } from './provider-stderr-tail'
import { DirectProviderChild } from './direct-provider-child'
import { providerWriterExitObserved } from './provider-writer-exit-proof'
import { registerAgentProcess } from '../memory/agent-process-registry'
import { managedProviderSourceUpdate } from './managed-provider-source-update'
import { noteRuntimeReleaseUser } from '../node-runtime/managed-runtime-release-users'
import { spawnProviderProcess } from './provider-process-spawn'
import { RetryableProcessExitProof } from '@orca/process-host/retryable-process-exit-proof'
import type { ProviderProcessLaunch } from './provider-process-launch'
import { processEnvWithoutAgentSession } from '../../shared/agent-launch/startup/parent-agent-session-env'
import {
  PROVIDER_BRIEF_SIGTERM_GRACE_MS,
  PROVIDER_SUPERVISOR_MAX_STOP_MS,
  createProviderSpawnSpec
} from './provider-process-supervisor'
import {
  terminateProviderProcessTree,
  type ProviderProcessTeardownVerdict
} from './provider-process-teardown'
import type { DescendantTreeVerdict } from '../pty/process-retirement/pty-descendant-exit-verification'
import { providerSpawnAbsence, type ProviderSpawnAbsence } from './provider-executable-missing'
import {
  acceptProviderWriterClose,
  closeProviderProcess,
  rootOnlyProviderClosePolicy,
  type ProviderProcessCloseOptions,
  type ProviderProcessCloseResult,
  type ProviderProcessTree
} from './provider-process-close'

export { STDERR_TAIL_MAX_CHARS }
export type {
  ProviderRelayStopReason,
  ProviderProcessExit,
  ManagedProviderProcess
} from './managed-provider-process-types'
import type {
  ProviderProcessExit,
  ManagedProviderProcess,
  ManagedProviderProcessOptions
} from './managed-provider-process-types'

export function spawnManagedProviderProcess(
  launch: ProviderProcessLaunch,
  options: ManagedProviderProcessOptions
): ManagedProviderProcess {
  const platform = options.platform ?? process.platform
  const closePolicy = options.policy ?? rootOnlyProviderClosePolicy
  const spec = createProviderSpawnSpec(
    launch,
    options.inheritedEnv ?? processEnvWithoutAgentSession(platform),
    platform,
    {
      // Owner death must request the same close as an explicit provider close.
      closeRequest: closePolicy(true).signalSupervisorOnClose
        ? 'stdin-end-and-sigterm'
        : 'stdin-end',
      ...(options.lifetime ? { lifetime: options.lifetime } : {}),
      ...(options.ownerExecutable ? { ownerExecutable: options.ownerExecutable } : {})
    }
  )
  const policy = closePolicy(spec.supervised)
  if (spec.supervised && !(policy.gracefulExitMs >= PROVIDER_SUPERVISOR_MAX_STOP_MS)) {
    throw new RangeError(
      `Supervised provider graceful exit must wait at least ${PROVIDER_SUPERVISOR_MAX_STOP_MS} ms; received ${policy.gracefulExitMs} ms`
    )
  }
  // Independent rename/copy/probe children also start outside the Chat router's acquisition path.
  managedProviderSourceUpdate.assertStartAllowed()
  const child = spawnProviderProcess(
    spec,
    options.spawnImpl,
    options.allowHost,
    options.useOwnerScope
  )
  const listeners = new Set<(exit: ProviderProcessExit) => void>()
  let observed: ProviderProcessExit | null = null
  let spawnFailed = false
  let spawnError: unknown = null
  let lastCloseResult: ProviderProcessCloseResult | null = null
  const exitProof = new RetryableProcessExitProof(options.acceptClose ?? acceptProviderWriterClose)
  let stderrDetached = false
  const stderr = new ProviderStderrTail(child, options)
  // A task or pipe can finish before its child exits; keep unproven roots in the update census.
  const { promise: exitPromise, resolve: resolveExit } = managedProviderSourceUpdate.createExit()
  // Once the process exits or its pipes close, its pid can name another process.
  let releaseAgentMemory: (() => void) | null = null
  let agentMemoryRetired = false
  const retireAgentMemory = (): void => {
    agentMemoryRetired = true
    releaseAgentMemory?.()
    releaseAgentMemory = null
  }
  const onChildExit = (code: number | null, signal: NodeJS.Signals | null): void =>
    observeExit({
      code,
      signal,
      processless: false,
      // Only a native owner loses an outcome; Orca never signals it, and it ignores TERM, INT and HUP.
      ...(child.outcomeLost ? { outcomeLost: true, ownerLost: true } : {}),
      ...(child.inputAtExit ? { inputAtExit: child.inputAtExit } : {})
    })
  const onChildError = (error: unknown): void => {
    spawnFailed ||= child.pid === undefined
    spawnError ??= error
  }
  const onChildClose = (code: number | null, signal: NodeJS.Signals | null): void => {
    retireAgentMemory()
    if (spawnFailed && child.pid === undefined) {
      observeExit({ code, signal, processless: true })
    }
  }
  const releaseChildErrorListener = (): void => {
    child.off('error', onChildError)
    child.off('error', ignoreProviderTransportError)
    child.on('error', ignoreProviderTransportError)
  }
  const observeExit = (exit: ProviderProcessExit): void => {
    if (observed) {
      return
    }
    observed = exit
    child.off('exit', onChildExit).off('close', onChildClose)
    if (stderrDetached) {
      releaseChildErrorListener()
    }
    retireAgentMemory()
    resolveExit()
    listeners.forEach((listener) => listener(exit))
    listeners.clear()
  }
  const detachStderr = (): void => {
    if (stderrDetached) {
      return
    }
    stderrDetached = true
    stderr.detach()
    if (observed) {
      releaseChildErrorListener()
    }
  }
  child.on('exit', onChildExit).on('error', onChildError).on('close', onChildClose)
  // Hosted launches publish their pid only once the agent host starts them.
  void awaitProviderChildSpawn(child).then(() => {
    // A chat running Orca's copy holds that release until it exits.
    void noteRuntimeReleaseUser([spec.command, ...spec.args], child.pid)
    if (child.pid !== undefined && !agentMemoryRetired && !child.numericIdentityRetired) {
      // A directly spawned owner keeps its pid until reaped, so its tree (what it still holds after the
      // CLI exits) counts until then. Otherwise, once the leader exits or its outcome is lost, its pid
      // can be reused while cleanup still runs.
      releaseAgentMemory = registerAgentProcess(
        (child instanceof DirectProviderChild ? child.raw.pid : undefined) ?? child.pid,
        child.pid,
        () =>
          (child instanceof DirectProviderChild ? directOwnerUnreaped(child.raw) : undefined) ??
          (child.leaderExited !== true && child.numericIdentityRetired !== true)
      )
    }
  })
  const rootVerdict = (): DescendantTreeVerdict =>
    observed ? 'exited' : child.pid === undefined ? 'unverifiable' : 'live'
  // Settled once a failure exists, so the cwd is stat'd at most once and only on failure.
  let absence: ProviderSpawnAbsence | null | undefined
  const spawnAbsence = (): ProviderSpawnAbsence | null => {
    if (absence !== undefined) {
      return absence
    }
    if (spawnError) {
      absence = providerSpawnAbsence(spawnError, launch.command, launch.cwd)
      return absence
    }
    return null
  }
  const terminateTree = (): Promise<ProviderProcessTeardownVerdict> =>
    terminateProviderProcessTree(child, {
      site: options.site,
      platform,
      supervised: spec.supervised
    })

  const knownWriterClose = (tree?: ProviderProcessTree): ProviderProcessCloseResult | null => {
    if (!lastCloseResult?.killDelivered && tree?.killDelivered) {
      lastCloseResult = { root: rootVerdict(), tree: tree.treeVerdict, killDelivered: true }
    }
    return lastCloseResult?.killDelivered ? lastCloseResult : null
  }

  const close = (
    tree?: ProviderProcessTree,
    closeOptions?: ProviderProcessCloseOptions
  ): Promise<ProviderProcessCloseResult> =>
    exitProof.run(async () => {
      const known = knownWriterClose(tree)
      if (known && !options.acceptClose) {
        return known
      }
      if (observed && !tree) {
        const result: ProviderProcessCloseResult = { root: 'exited', tree: null }
        lastCloseResult ??= result
        return result
      }
      const result = await closeProviderProcess({
        child,
        exitPromise,
        rootVerdict,
        supervised: spec.supervised,
        policy,
        tree,
        terminateTree,
        ...(closeOptions?.grace === 'brief'
          ? { briefGraceMs: PROVIDER_BRIEF_SIGTERM_GRACE_MS }
          : {})
      })
      if (result.root !== 'exited' && (await providerWriterExitObserved(child, platform))) {
        observeExit({ code: null, signal: null, processless: false, outcomeLost: true })
      }
      lastCloseResult = {
        ...result,
        root: rootVerdict(),
        ...(lastCloseResult?.killDelivered || tree?.killDelivered ? { killDelivered: true } : {})
      }
      return lastCloseResult
    })

  return {
    child,
    supervised: spec.supervised,
    exitPromise,
    get exitStatus() {
      return observed
    },
    get processless() {
      return observed?.processless ?? false
    },
    get rootVerdict() {
      return rootVerdict()
    },
    get rootExitObserved() {
      return observed !== null && !observed.processless && !observed.outcomeLost
    },
    get executableMissing() {
      return spawnAbsence() === 'executable'
    },
    get spawnAbsence() {
      return spawnAbsence()
    },
    stderrTail: () => stderr.read(),
    detachStderr,
    detachedJobs: () => readProviderDetachedJobs(child.pid, spec.program),
    get lastCloseResult() {
      return lastCloseResult
    },
    onExit(listener) {
      if (observed) {
        listener(observed)
      } else {
        listeners.add(listener)
      }
    },
    terminateTree,
    close,
    closeWriter(tree, closeOptions) {
      const known = knownWriterClose(tree)
      return known ? Promise.resolve(known) : close(tree, closeOptions)
    }
  }
}
