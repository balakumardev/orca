import React from 'react'
import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { setActivityOnlyMine, useActivityOnlyMine } from './activity-only-mine-filter'

/** The Activity options checkbox that hides agents another agent, a bot, an automation or the CLI started. */
export function ActivityOnlyMineFilterItem(): React.JSX.Element {
  const t = useTranslate()
  const onlyMine = useActivityOnlyMine()
  return (
    <DropdownMenuCheckboxItem
      checked={onlyMine}
      onCheckedChange={(checked) => setActivityOnlyMine(checked === true)}
      onSelect={(event) => event.preventDefault()}
    >
      {t(
        'auto.components.activity.ActivityOnlyMineFilterItem.showOnlyMine',
        'Show only agents I started'
      )}
    </DropdownMenuCheckboxItem>
  )
}
