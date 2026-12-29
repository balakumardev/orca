/**
 * Create a new terminal tab and queue the agent's launch command, optionally
 * with an initial prompt.
 *
 * Submission mode follows `promptInjectionMode`: argv/flag agents fold the
 * prompt into the launch command; followup-path agents launch empty and get a
 * post-ready draft paste. Callers can override via `promptDelivery`.
 *
 * Returns `null` for cancellation; preparation failures return a notified refusal.
 */
export { launchAgentInNewTabWithOutcome } from './launch-agent-in-new-tab-launch'
