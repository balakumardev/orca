import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'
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
          keywords: searchKeywords([
            ['auto.components.settings.general.search.7887a2c262', 'folder'],
            ['settings.folderSearch.keywordSearch', 'search'],
            ['settings.general.search.keywords.location', 'location'],
            ['settings.folderSearch.keywordHome', 'home'],
            ['settings.folderSearch.keywordPalette', 'palette'],
            ['settings.general.search.keywords.root', 'root']
          ])
        })
      ]
    : []
}
