export function truncatePreservingSurrogates(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value
  }
  const truncated = value.slice(0, maxLength)
  const lastCode = truncated.charCodeAt(truncated.length - 1)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    return truncated.slice(0, -1)
  }
  return truncated
}

function normalizeScanLabel(value: string): string {
  return value.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')
}

export function previewDuplicatesIdentity(preview: string, labels: readonly string[]): boolean {
  const normalized = normalizeScanLabel(preview)
  if (!normalized) {
    return true
  }
  return labels.some((label) => normalized === normalizeScanLabel(label))
}
