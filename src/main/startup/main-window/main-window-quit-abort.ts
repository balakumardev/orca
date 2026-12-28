import { abortMainProcessQuit } from '../quit/main-process-quit'
import { cancelSourceUpdateQuit } from '../../updater/custom/source-update-handoff'

/** A quit veto must not leave nonpersistent sessions fenced by the source updater. */
export function abortMainWindowQuit(): void {
  abortMainProcessQuit()
  cancelSourceUpdateQuit()
}
