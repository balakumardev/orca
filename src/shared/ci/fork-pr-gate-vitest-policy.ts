// Fork PR gate policy kept in TypeScript so config/vitest.config.ts stays within the node tsconfig project.
export const FORK_PR_GATE_EXCLUDES: string[] =
  process.env.FORK_PR_GATE === '1' ? ['tests/e2e/cross-version-wire/**'] : []

const WHOLE_SUITE_TRIGGERS = ['**/config/**']

export function forkPrGateRerun(triggers: string[]): string[] {
  return process.env.FORK_PR_GATE === '1'
    ? triggers.filter((trigger) => !WHOLE_SUITE_TRIGGERS.includes(trigger))
    : triggers
}
