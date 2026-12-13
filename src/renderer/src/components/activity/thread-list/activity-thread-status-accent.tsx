import React from 'react'
import { cn } from '@/lib/class-names'
import type { AgentDotState } from '../../../../../shared/agent-dot-state'

/** A status's left stripe and resting row tint, in the hues AgentStateDot paints so a row and its dot agree. */
type StatusAccent = { stripe: string; tint: string | null }

// Tints stay at or below 6% (light) and 10% (dark) over the sidebar, so every text on a row keeps 4.5:1 contrast.
const WORKING: StatusAccent = {
  stripe: 'bg-agent-working',
  tint: 'bg-agent-working/6 dark:bg-agent-working/10'
}
const NEEDS_YOU: StatusAccent = {
  stripe: 'bg-agent-question',
  // 4% in light: the orange question text on a waiting row would fall to 4.45:1 at 6%.
  tint: 'bg-agent-question/4 dark:bg-agent-question/10'
}
const MISSING_EVIDENCE: StatusAccent = { stripe: 'bg-amber-500/60', tint: null }

const STATUS_ACCENTS: Record<AgentDotState, StatusAccent> = {
  working: WORKING,
  monitoring: WORKING,
  blocked: NEEDS_YOU,
  waiting: NEEDS_YOU,
  permission: NEEDS_YOU,
  failed: { stripe: 'bg-red-500', tint: 'bg-red-500/6 dark:bg-red-500/10' },
  done: { stripe: 'bg-emerald-500', tint: 'bg-emerald-500/6 dark:bg-emerald-500/10' },
  // Stronger than the idle dot's grey, which as a thin stripe would barely show; still lighter than interrupted.
  idle: { stripe: 'bg-neutral-400 dark:bg-neutral-500', tint: null },
  interrupted: { stripe: 'bg-muted-foreground', tint: null },
  unverifiable: MISSING_EVIDENCE,
  unconfirmed: MISSING_EVIDENCE
}

/** Colour-codes an Activity row by status; render it first inside an `isolate` row named `group/activity-row`. */
export function ActivityThreadStatusAccent({
  state,
  quiet
}: {
  state: AgentDotState
  /** The open or multi-selected row: its own highlight already darkens the surface, so it gets no tint. */
  quiet: boolean
}): React.JSX.Element {
  const { stripe, tint } = STATUS_ACCENTS[state]
  return (
    <>
      {tint && !quiet ? (
        // Behind the content (-z-10 in the isolated row), so text keeps its own colour; hover shows its plain wash.
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 -z-10 rounded-[inherit] group-hover/activity-row:hidden',
            tint
          )}
        />
      ) : null}
      {/* In the row's left padding, clear of the state dot and the text. */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-1.5 left-0 w-[3px] rounded-full',
          stripe
        )}
      />
    </>
  )
}
