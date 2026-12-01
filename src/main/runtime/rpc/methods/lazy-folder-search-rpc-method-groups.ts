import { prefixRpcMethodGroup, type LazyRpcMethodGroup } from '../lazy-rpc-method-group'

// Fork: the server dispatches only methods listed in the eager set or a lazy group; without this the remote Cmd+J folder search is unknown to a paired server.
export const LAZY_FOLDER_SEARCH_RPC_METHOD_GROUPS: readonly LazyRpcMethodGroup[] = [
  prefixRpcMethodGroup(
    ['folderSearch.'],
    async () => (await import('./projects/folder-search')).FOLDER_SEARCH_METHODS
  )
]
