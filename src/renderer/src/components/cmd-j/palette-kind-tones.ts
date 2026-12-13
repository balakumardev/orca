// Fork deviation from "color is state only" (docs/STYLEGUIDE.md): raw Tailwind hues here, like the Activity stripe, so main.css (an upstream file) stays untouched.
// Color is never the only signal: every kind keeps its glyph or label. Hues avoid the state hues (yellow, orange, emerald, red, blue) and the remote-host hue (sky).
export type PaletteKind =
  | 'worktree'
  | 'folder-workspace'
  | 'tab'
  | 'project'
  | 'group'
  | 'project-create'
  | 'folder'
  | 'session'
  | 'action'

type PaletteKindTone = { rail: string; icon: string; dot: string }

const VIOLET: PaletteKindTone = {
  rail: 'before:bg-violet-600 dark:before:bg-violet-400',
  icon: 'text-violet-600 dark:text-violet-400',
  dot: 'bg-violet-600 dark:bg-violet-400'
}
const TEAL: PaletteKindTone = {
  rail: 'before:bg-teal-700 dark:before:bg-teal-400',
  icon: 'text-teal-700 dark:text-teal-400',
  dot: 'bg-teal-700 dark:bg-teal-400'
}
const SLATE: PaletteKindTone = {
  rail: 'before:bg-slate-600 dark:before:bg-slate-400',
  icon: 'text-slate-600 dark:text-slate-400',
  dot: 'bg-slate-600 dark:bg-slate-400'
}
const FUCHSIA: PaletteKindTone = {
  rail: 'before:bg-fuchsia-600 dark:before:bg-fuchsia-400',
  icon: 'text-fuchsia-600 dark:text-fuchsia-400',
  dot: 'bg-fuchsia-600 dark:bg-fuchsia-400'
}
const LIME: PaletteKindTone = {
  rail: 'before:bg-lime-700 dark:before:bg-lime-400',
  icon: 'text-lime-700 dark:text-lime-400',
  dot: 'bg-lime-700 dark:bg-lime-400'
}
const PINK: PaletteKindTone = {
  rail: 'before:bg-pink-600 dark:before:bg-pink-400',
  icon: 'text-pink-600 dark:text-pink-400',
  dot: 'bg-pink-600 dark:bg-pink-400'
}

const TONES: Record<PaletteKind, PaletteKindTone | null> = {
  worktree: VIOLET,
  'folder-workspace': TEAL,
  tab: SLATE,
  project: FUCHSIA,
  group: FUCHSIA,
  'project-create': FUCHSIA,
  folder: LIME,
  session: PINK,
  action: null
}

/** Marks a row's kind for the rail (the shared palette-row shape draws it) and for tests. */
export function paletteKindItemProps(kind: PaletteKind): {
  'data-palette-kind': PaletteKind
  className?: string
} {
  const rail = TONES[kind]?.rail
  return rail ? { 'data-palette-kind': kind, className: rail } : { 'data-palette-kind': kind }
}

export function paletteKindIconClass(kind: PaletteKind): string {
  return TONES[kind]?.icon ?? 'text-muted-foreground/85'
}

export function paletteKindDotClass(kind: PaletteKind): string | null {
  return TONES[kind]?.dot ?? null
}
