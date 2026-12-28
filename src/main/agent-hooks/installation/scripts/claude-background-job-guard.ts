// Claude and CodeBuddy background jobs, and the agents they spawn (e.g. `codex exec`), inherit the
// dispatching pane's ORCA_* env, so their pane key names a pane they do not run in (#9236, #24516, #41084).
// Windows exits before owning stdin: the caller may abandon it, and draining would hang (#11549).
export const WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD = [
  'if not "%CLAUDE_JOB_DIR%"=="" exit /b 0',
  'if not "%CODEBUDDY_JOB_DIR%"=="" exit /b 0',
  'if "%CODEBUDDY_SESSION_KIND%"=="bg" exit /b 0'
].join('\r\n')

// POSIX callers must capture stdin first so the agent never sees EPIPE.
// `admitMarkedJob` (Claude's own script on the local host only: SSH and WSL listeners have no gate)
// posts a job's hook named by its directory instead; the host drops it unless the pane's own
// transcript proves the continuation. Such a hook is never spooled (a replay carries no marker), asks
// for no decision, and skips process capture (a worker is not the pane's agent).
export function buildPosixClaudeBackgroundJobGuardLines(
  options: { admitMarkedJob?: boolean } = {}
): string[] {
  if (!options.admitMarkedJob) {
    return [
      'if [ -n "$CLAUDE_JOB_DIR" ]; then',
      '  exit 0',
      'fi',
      'if [ -n "$CODEBUDDY_JOB_DIR" ] || [ "$CODEBUDDY_SESSION_KIND" = bg ]; then',
      '  exit 0',
      'fi'
    ]
  }
  return [
    'if [ -n "$CODEBUDDY_JOB_DIR" ] || [ "$CODEBUDDY_SESSION_KIND" = bg ]; then',
    '  exit 0',
    'fi',
    'orca_claude_job=',
    'if [ -n "$CLAUDE_JOB_DIR" ]; then',
    '  orca_claude_job=${CLAUDE_JOB_DIR%/}',
    '  orca_claude_job=${orca_claude_job##*/}',
    '  case "$orca_claude_job" in',
    '    [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;;',
    '    *) exit 0 ;;',
    '  esac',
    '  spool_hook_event() { :; }',
    '  orca_hook_decides=',
    '  ORCA_HOOK_AGENT_PID=',
    'fi'
  ]
}
