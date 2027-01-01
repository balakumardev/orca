import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'

const ABSOLUTE_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
}

export function formatAbsoluteDate(timestamp: number, intlLocale?: string): string {
  return uiDateTimeFormat(ABSOLUTE_DATE_OPTIONS, intlLocale).format(new Date(timestamp))
}

export function formatRelativeTime(
  timestamp: number,
  now = Date.now(),
  intlLocale?: string
): string {
  return formatUiRelativeTime(timestamp - now, intlLocale, now)
}
