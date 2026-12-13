import { createActivityStoredFlag } from './activity-stored-flag'

const descriptionFlag = createActivityStoredFlag('orca-custom.activity.showDescription')

/** Whether Activity rows show the multi-line status preview under the title; hidden until opted in. */
export function getActivityDescriptionVisible(): boolean {
  return descriptionFlag.get()
}

export function setActivityDescriptionVisible(next: boolean): void {
  descriptionFlag.set(next)
}

export function useActivityDescriptionVisible(): boolean {
  return descriptionFlag.useValue()
}
