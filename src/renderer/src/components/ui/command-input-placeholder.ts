/** The command input compares a placeholder to its aria-label without the trailing ellipsis. */
export function withoutTrailingEllipsis(value: string | undefined): string | undefined {
  return value
    ?.trim()
    .replace(/(?:\.{3}|…)$/, '')
    .trimEnd()
}
