/** Folder rows and folder search run on the execution host whose filesystem they touch. */
export const MOBILE_FOLDER_RPC_METHODS = [
  'folderWorkspace.delete',
  'folderWorkspace.list',
  'folderSearch.list',
  'folderSearch.resolve'
] as const
