#!/usr/bin/env node
// Cross-compile the `darwin-x64` orcad prebuild slot on an Apple Silicon Mac (no Rosetta or hosted Intel runner needed).
// Uses upstream's own slot-content helpers, pinned Node headers, and native-binary format verifier.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { runProcessSync } from '@orca/process-host'
import { NODE_RUNTIME_PIN } from '../../src/shared/node-runtime/node-runtime-pin.ts'
import { ORCAD_PROVIDER_EXEC_SLOT_FILE } from '../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import { buildJournalFileLock } from '../../config/scripts/native-build/build-journal-file-lock.mjs'
import { verifyNativeBinaryFormat } from '../../config/scripts/native-build/native-binary-format.mjs'
import { buildProviderExec } from '../../config/scripts/native-build/posix/build-provider-exec.mjs'
import {
  assertNodePtyPatchApplied,
  ORCAD_PREBUILDS_DIR
} from '../../config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs'
import { stageNodeAddonApi } from '../../config/scripts/orcad-distribution/prebuilds/orcad-prebuild-node-gyp.mjs'
import {
  findPostBaselineNodeApiNames,
  mergeManifest,
  prebuildCompileGypi,
  readManifest,
  sha256Of,
  SLOT_NAPI_VERSION,
  slotSourceFiles
} from '../../config/scripts/orcad-distribution/prebuilds/orcad-prebuild-slot-contents.mjs'
import { preparePinnedNodeDir } from '../../config/scripts/orcad-distribution/prebuilds/pinned-node-downloads.mjs'

const require = createRequire(import.meta.url)
const ROOT = resolve(import.meta.dirname, '../..')
const SLOT = 'darwin-x64'
const WORK_DIR = join(ROOT, 'out', 'orcad-prebuild-work', SLOT)
const SLOT_DIR = join(ORCAD_PREBUILDS_DIR, SLOT)

if (process.platform !== 'darwin') {
  throw new Error(`[build-darwin-x64-prebuild] must run on macOS, got ${process.platform}`)
}

const sourceDir = dirname(require.resolve('node-pty/package.json'))
assertNodePtyPatchApplied(sourceDir)

const stagedDir = join(WORK_DIR, 'node-pty')
rmSync(WORK_DIR, { recursive: true, force: true })
mkdirSync(stagedDir, { recursive: true })
for (const entry of ['package.json', 'binding.gyp', 'src']) {
  cpSync(join(sourceDir, entry), join(stagedDir, entry), { recursive: true })
}
stageNodeAddonApi(sourceDir, stagedDir)

const nodeDir = await preparePinnedNodeDir({ target: SLOT, workDir: join(WORK_DIR, 'nodedir') })
const compileGypi = join(WORK_DIR, 'prebuild-compile.gypi')
writeFileSync(compileGypi, prebuildCompileGypi({ staticCxxRuntime: false }))

console.log(
  `[build-darwin-x64-prebuild] cross-compiling patched node-pty for ${SLOT} against Node ${NODE_RUNTIME_PIN.version} headers, N-API ${SLOT_NAPI_VERSION} ...`
)
const gypResult = runProcessSync({
  program: process.execPath,
  args: [
    join(ROOT, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'),
    'rebuild',
    '--arch=x64',
    `--nodedir=${nodeDir}`,
    '--',
    '-I',
    compileGypi
  ],
  cwd: stagedDir,
  env: process.env,
  stdio: 'inherit',
  timeoutMs: null
})
if (gypResult.code !== 0) {
  throw new Error(`[build-darwin-x64-prebuild] node-gyp rebuild failed (status ${gypResult.code})`)
}

const buildDir = join(stagedDir, 'build', 'Release')
buildJournalFileLock(join(buildDir, 'journal-file-lock'), 'x64')
const providerExec = buildProviderExec({ target: SLOT })

rmSync(SLOT_DIR, { recursive: true, force: true })
const files = {}
for (const [relative, source] of [
  ...slotSourceFiles({
    platform: 'darwin',
    arch: 'x64',
    buildDir,
    nodePtyDir: sourceDir
  }),
  [ORCAD_PROVIDER_EXEC_SLOT_FILE, providerExec]
]) {
  if (!existsSync(source)) {
    throw new Error(`[build-darwin-x64-prebuild] ${SLOT} needs ${relative}, missing ${source}`)
  }
  const destination = join(SLOT_DIR, ...relative.split('/'))
  mkdirSync(dirname(destination), { recursive: true })
  cpSync(source, destination)
  if (relative.endsWith('.node')) {
    const header = readFileSync(destination).subarray(0, 16)
    if (
      header.length < 16 ||
      header.readUInt32LE(0) !== 0xfeedfacf ||
      header.readUInt32LE(4) !== 0x01000007
    ) {
      throw new Error(
        `[build-darwin-x64-prebuild] ${SLOT}/${relative} is not a 64-bit x86_64 Mach-O addon`
      )
    }
  } else {
    verifyNativeBinaryFormat(destination, 'darwin', 'x64')
  }
  files[relative] = sha256Of(destination)
  if (relative.endsWith('.node')) {
    const newer = findPostBaselineNodeApiNames(readFileSync(destination))
    if (newer.length > 0) {
      throw new Error(
        `[build-darwin-x64-prebuild] ${SLOT}/${relative} imports ${newer.join(', ')}, above N-API ${SLOT_NAPI_VERSION}`
      )
    }
  }
  console.log(`[build-darwin-x64-prebuild] stored ${SLOT}/${relative}`)
}

const manifest = mergeManifest(readManifest(ORCAD_PREBUILDS_DIR), {
  slot: SLOT,
  version: require('node-pty/package.json').version,
  napi: SLOT_NAPI_VERSION,
  nodeHeaders: NODE_RUNTIME_PIN.version,
  entry: {
    platform: 'darwin',
    arch: 'x64',
    libc: 'none',
    glibc: null,
    napi: SLOT_NAPI_VERSION,
    files
  }
})
const manifestPath = join(ORCAD_PREBUILDS_DIR, 'manifest.json')
writeFileSync(`${manifestPath}.${process.pid}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`)
renameSync(`${manifestPath}.${process.pid}.tmp`, manifestPath)
console.log(`[build-darwin-x64-prebuild] ok — slots ${Object.keys(manifest.slots).join(', ')}`)
