import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { GENERAL_SETTING_ANCHORS, generalSetting } from './general-setting-anchors'

/** The local folder picker is available only in the desktop client. */
export function getGeneralFolderSearchDescriptors() {
  return !isWebClientLocation()
    ? [
        generalSetting(GENERAL_SETTING_ANCHORS.folderSearch, {
          title: translate('settings.folderSearch.title', 'Folder search locations'),
          description: translate(
            'settings.folderSearch.description',
            'Search these local folders and up to three levels of subfolders in the jump palette.'
          ),
          keywords: [
            ...translateSearchKeyword(
              'auto.components.settings.general.search.7887a2c262',
              'folder'
            ),
            ...translateSearchKeyword('settings.folderSearch.keywordSearch', 'search'),
            ...translateSearchKeyword('settings.general.search.keywords.location', 'location'),
            ...translateSearchKeyword('settings.folderSearch.keywordHome', 'home'),
            ...translateSearchKeyword('settings.folderSearch.keywordPalette', 'palette'),
            ...translateSearchKeyword('settings.general.search.keywords.root', 'root')
          ]
        })
      ]
    : []
}
