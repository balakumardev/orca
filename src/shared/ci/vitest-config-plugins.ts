import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { normalizePath, transformWithOxc } from 'vite'
import type { Plugin } from 'vitest/config'

export const LOCALE_URL_PREFIX = '\0orca-locale:'

/** Summarize per-file worker routing arrays so filter misses do not dump ~1 MB of paths. */
export function compactNoTestFoundOutputPlugin(args: {
  scopedFiles: string[] | undefined
  unitInclude: string[]
  nodeProjectExclude: () => string[]
}): Plugin {
  const patched = new WeakSet<object>()
  return {
    name: 'compact-no-test-found-output',
    configureVitest({ vitest }) {
      if (patched.has(vitest.logger)) {
        return
      }
      patched.add(vitest.logger)
      const original = vitest.logger.printNoTestFound.bind(vitest.logger)
      const nodeProjectExclude = args.nodeProjectExclude()
      vitest.logger.printNoTestFound = (filters) => {
        const restored = vitest.projects.map((project) => {
          const { include, exclude } = project.config
          if (args.scopedFiles) {
            project.config.include = args.unitInclude
          } else if (include && include.length > args.unitInclude.length) {
            project.config.include = [`(${include.length} worker routing patterns)`]
          }
          if (exclude && exclude.length > nodeProjectExclude.length) {
            project.config.exclude = [
              ...nodeProjectExclude,
              `(${exclude.length - nodeProjectExclude.length} worker routing patterns)`
            ]
          }
          return () => {
            project.config.include = include
            project.config.exclude = exclude
          }
        })
        try {
          original(filters)
        } finally {
          for (const restore of restored) {
            restore()
          }
        }
      }
    }
  }
}

/** These plain TS consumers need no Expo app configuration in root-only installs. */
export function phoneContractOxcPlugin(phoneContractPattern: RegExp): Plugin {
  return {
    name: 'phone-contract-oxc',
    enforce: 'pre',
    async transform(source, id) {
      const filename = normalizePath(id.split('?')[0])
      if (!phoneContractPattern.test(filename)) {
        return null
      }
      const result = await transformWithOxc(source, filename, { tsconfig: false })
      for (const warning of result.warnings) {
        this.warn(warning)
      }
      return { code: result.code, map: result.map }
    }
  }
}

/** Unit tests have no asset server; retain real catalog parsing through fetch(data:). */
export function localeCatalogTestAssetsPlugin(): Plugin {
  return {
    name: 'locale-catalog-test-assets',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        !source.endsWith('.json?url') ||
        !importer ||
        !normalizePath(importer).endsWith('/src/renderer/src/i18n/i18n.ts')
      ) {
        return null
      }
      // Keep Vite from hashing every JSON file and caching its multi-megabyte data URL.
      const locale = /^\.\/locales\/([A-Za-z-]+)\.json\?url$/.exec(source)
      return locale ? `${LOCALE_URL_PREFIX}${locale[1]}` : null
    },
    load(id: string) {
      const normalized = normalizePath(id)
      if (normalized.endsWith('/@pierre/highlights/dist/highlights.wasm?url')) {
        const wasm = readFileSync(id.slice(0, -4)).toString('base64')
        return `export default ${JSON.stringify(`data:application/wasm;base64,${wasm}`)}`
      }
      if (/\/@vscode\/tree-sitter-wasm\/wasm\/[A-Za-z0-9_-]+\.wasm\?url$/.test(normalized)) {
        const fileName = normalized.slice(normalized.lastIndexOf('/') + 1, -4)
        return [
          `import { createRequire } from 'node:module'`,
          `const require = createRequire(import.meta.url)`,
          `export default require.resolve(${JSON.stringify(`@vscode/tree-sitter-wasm/wasm/${fileName}`)})`
        ].join('\n')
      }
      if (id.startsWith(LOCALE_URL_PREFIX)) {
        const file = `${id.slice(LOCALE_URL_PREFIX.length)}.json`
        this.addWatchFile(resolve('src/renderer/src/i18n/locales', file))
        return [
          `import { readFileSync } from 'node:fs'`,
          `import { join } from 'node:path'`,
          `const file = join(process.cwd(), 'src/renderer/src/i18n/locales', ${JSON.stringify(file)})`,
          `export default 'data:application/json;base64,' + readFileSync(file, 'base64')`
        ].join('\n')
      }
      if (/\/i18n\/locales\/[A-Za-z-]+\.json\?url$/.test(normalized)) {
        const catalog = readFileSync(id.slice(0, -4)).toString('base64')
        return `export default ${JSON.stringify(`data:application/json;base64,${catalog}`)}`
      }
      // Main reads `?asset` catalogs from disk; emit no absolute path so cached transforms stay relocatable.
      const asset = /[\\/]i18n[\\/]locales[\\/]([A-Za-z-]+\.json)\?asset$/.exec(id)
      if (asset) {
        const file = JSON.stringify(asset[1])
        return [
          `import { join } from 'node:path'`,
          `import { fileURLToPath } from 'node:url'`,
          `const url = new URL(${JSON.stringify(`./${asset[1]}`)}, import.meta.url)`,
          `export default url.protocol === 'file:' ? fileURLToPath(url) : join(process.cwd(), 'src/renderer/src/i18n/locales', ${file})`
        ].join('\n')
      }
      return null
    }
  }
}

// Raw runs skip the pinned Bun and the shared transform cache, which doubles their CPU.
export function refuseRawVitest(): void {
  const {
    CI,
    ORCA_ALLOW_RAW_VITEST,
    ORCA_TEST_NODE_EXECUTABLE,
    npm_lifecycle_event,
    VITEST_VSCODE
  } = process.env
  if (
    !CI &&
    !ORCA_ALLOW_RAW_VITEST &&
    !ORCA_TEST_NODE_EXECUTABLE &&
    !npm_lifecycle_event &&
    !VITEST_VSCODE
  ) {
    throw new Error(
      'Run tests with `pnpm test <file> --maxWorkers=2`, or without pnpm: `node config/scripts/test-runtime/execution-policy/run-vitest.mjs run --config config/vitest.config.ts <file>`. ORCA_ALLOW_RAW_VITEST=1 allows raw vitest.'
    )
  }
}
