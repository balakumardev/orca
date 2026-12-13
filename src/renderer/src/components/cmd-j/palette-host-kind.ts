import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'

export type PaletteHostKind = 'local' | 'ssh' | 'remote' | 'wsl'

/** Where a row lives: this computer, an SSH target, a paired Orca server, or a WSL distro. */
export function getPaletteHostKind(
  hostId: string | null | undefined,
  wslDistro: string | null
): PaletteHostKind {
  const parsed = parseExecutionHostId(hostId)
  if (!parsed || parsed.kind === 'local') {
    return 'local'
  }
  if (parsed.kind === 'ssh') {
    return 'ssh'
  }
  return wslDistro ? 'wsl' : 'remote'
}
