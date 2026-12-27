// Fork PR gate behavior from config/fork-pr-gate-*.mjs, kept in TS so config/vitest.config.ts adds no unlisted .mjs import.
const WHOLE_SUITE_TRIGGERS = ['**/config/**']

export const forkPrGateTestConfig = {
  excludes(base: string[]): string[] {
    return process.env.FORK_PR_GATE === '1' ? [...base, 'tests/e2e/cross-version-wire/**'] : base
  },
  forceRerunTriggers(triggers: string[]): string[] {
    return process.env.FORK_PR_GATE === '1'
      ? triggers.filter((trigger) => !WHOLE_SUITE_TRIGGERS.includes(trigger))
      : triggers
  }
}
