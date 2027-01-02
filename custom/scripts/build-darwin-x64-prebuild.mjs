#!/usr/bin/env node
// Builds the `darwin-x64` orcad prebuild slot on an Apple Silicon Mac (no Rosetta or hosted Intel runner needed).
// It runs upstream's own slot build as x64, so a file upstream adds to the macOS slots is built here too.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { verifyNativeBinaryFormat } from '../../config/scripts/native-build/native-binary-format.mjs'
import { ORCAD_PREBUILDS_DIR } from '../../config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs'
import { readManifest } from '../../config/scripts/orcad-distribution/prebuilds/orcad-prebuild-slot-contents.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const SLOT = 'darwin-x64'
const BUILDER = join(ROOT, 'config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs')
// The builder and its helpers read process.arch; node-gyp runs as a child process and reads npm_config_arch.
const RUN_AS_X64 = `data:text/javascript,process.env.npm_config_arch='x64';Object.defineProperty(process,'arch',{value:'x64'})`

if (process.platform !== 'darwin') {
  throw new Error(`[build-darwin-x64-prebuild] must run on macOS, got ${process.platform}`)
}

const build = spawnSync(
  process.execPath,
  [
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    '--import',
    RUN_AS_X64,
    BUILDER,
    `--slot=${SLOT}`
  ],
  { cwd: ROOT, stdio: 'inherit' }
)
if (build.status !== 0) {
  throw new Error(`[build-darwin-x64-prebuild] the slot build failed (status ${build.status})`)
}

// A build step that ignored the arch would ship an arm64 binary to Intel hosts, so check every file.
const entry = readManifest(ORCAD_PREBUILDS_DIR)?.slots?.[SLOT]
if (entry?.arch !== 'x64') {
  throw new Error(`[build-darwin-x64-prebuild] the manifest has no x64 entry for ${SLOT}`)
}
for (const relative of Object.keys(entry.files)) {
  const path = join(ORCAD_PREBUILDS_DIR, SLOT, ...relative.split('/'))
  if (relative.endsWith('.node')) {
    // An addon is a bundle, which upstream's verifier (executables only) refuses.
    const header = readFileSync(path).subarray(0, 8)
    if (header.readUInt32LE(0) !== 0xfeedfacf || header.readUInt32LE(4) !== 0x01000007) {
      throw new Error(`[build-darwin-x64-prebuild] ${SLOT}/${relative} is not an x86_64 Mach-O`)
    }
  } else {
    verifyNativeBinaryFormat(path, 'darwin', 'x64')
  }
}
console.log(`[build-darwin-x64-prebuild] ok — ${SLOT}: ${Object.keys(entry.files).join(', ')}`)
