import { MOBILE_FOLDER_RPC_METHODS } from './runtime-rpc-mobile-folder-methods'
import { MOBILE_PROJECT_RPC_METHODS } from './runtime-rpc-mobile-project-methods'

/** Projects, groups, folder rows and folder search, spread into the execution-host routes. */
export const MOBILE_PROJECT_FOLDER_RPC_METHODS = [
  ...MOBILE_PROJECT_RPC_METHODS,
  ...MOBILE_FOLDER_RPC_METHODS
] as const
