import type { GitHubProjectSettings } from '../github/projects/project-types'
import type { GitLabProjectSettings } from '../gitlab/gitlab-types'
import type { CommitMessageAiSettings } from '../source-control/ai/generation/commit-message-ai-types'
import type { SourceControlAiSettings } from '../source-control/ai/settings/source-control-ai-settings-types'
import type { TelemetrySettings } from '../telemetry/telemetry-settings-types'
import type { VoiceSettings } from '../speech/speech-types'
import type { AiVaultSearchSettings } from '../ai-vault/search/ai-vault-search-settings'

export type GlobalSettingsIntegrations = {
  /** GitHub Project pinned/recent/active/last-view state; persistence hydrates defaults for older profiles. */
  githubProjects?: GitHubProjectSettings
  /** AI commit-message config (agent, model, per-model thinking, prompt suffix). Optional to avoid migrating existing profiles. */
  commitMessageAi?: CommitMessageAiSettings
  /** Source-control AI generation settings for commit messages and hosted-review drafts. */
  sourceControlAi?: SourceControlAiSettings
  /** GitLab project preferences (pinned + recent paths). Optional for pre-GitLab profiles; persistence merge fills the default. */
  gitlabProjects?: GitLabProjectSettings
  /** Anonymous telemetry consent, identity, frozen experiments, and daily usage limits; optional before migration. */
  telemetry?: TelemetrySettings
  /** Voice/dictation settings; persistence merge hydrates getDefaultSettings() values for older profiles. */
  voice?: VoiceSettings
  /** One-shot migration flag for the Auto dictation-mode default; after migration an explicit Toggle sticks. */
  voiceDictationModeDefaultedToAuto?: boolean
  /** Transcript full-text search consent + retention. Absent means off; nothing indexes until the user opts in. */
  aiVaultSearch?: AiVaultSearchSettings
}
