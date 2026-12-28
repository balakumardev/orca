import React from 'react'
import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { setActivityOnlyMine, useActivityOnlyMine } from './activity-only-mine-filter'
import {
  setActivityHideFinishedOthers,
  useActivityHideFinishedOthers
} from './activity-hide-finished-others-filter'

/** Activity options checkboxes for hiding agents another agent, a bot, an automation or the CLI started. */
export function ActivityOnlyMineFilterItem(): React.JSX.Element {
  const t = useTranslate()
  const onlyMine = useActivityOnlyMine()
  const hideFinishedOthers = useActivityHideFinishedOthers()
  return (
    <>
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
      <DropdownMenuCheckboxItem
        checked={hideFinishedOthers}
        onCheckedChange={(checked) => setActivityHideFinishedOthers(checked === true)}
        onSelect={(event) => event.preventDefault()}
      >
        {t(
          'auto.components.activity.ActivityOnlyMineFilterItem.hideFinishedOthers',
          'Hide finished bot & worker agents'
        )}
      </DropdownMenuCheckboxItem>
    </>
  )
}
