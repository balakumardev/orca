import type { ProjectClaudeBinding } from './project-claude-binding'

let installed: ProjectClaudeBinding | undefined

/** Installed only in the desktop process, beside the Claude profile router. */
export function installProjectClaudeBinding(binding: ProjectClaudeBinding | undefined): void {
  installed = binding
}

export function getProjectClaudeBinding(): ProjectClaudeBinding | undefined {
  return installed
}
