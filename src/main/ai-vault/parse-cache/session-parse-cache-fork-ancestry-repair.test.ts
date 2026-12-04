import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { SessionParseCacheDatabase } from './session-parse-cache-database'

const REPAIR_KEY = 'claude_fork_ancestry_rows_version'
const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function withDatabase<T>(path: string, run: (db: SyncDatabase) => T): T {
  const db = new SyncDatabase(path)
  try {
    return run(db)
  } finally {
    db.close()
  }
}

function insertRows(path: string, agents: string[]): void {
  withDatabase(path, (db) => {
    const insert = db.prepare(
      `INSERT OR REPLACE INTO rows(path, mtime_ms, size_bytes, platform, sidecar, session, skipped_records, seen_at)
       VALUES (?, 1, 1, 'darwin', NULL, ?, '[]', 1)`
    )
    for (const agent of agents) {
      insert.run(`/${agent}.jsonl`, JSON.stringify({ agent, sessionId: `${agent}-1` }))
    }
  })
}

function rowPaths(path: string): string[] {
  return withDatabase(path, (db) =>
    db
      .prepare('SELECT path FROM rows ORDER BY path')
      .all()
      .map((row) => String(row.path))
  )
}

// A cached Claude row has no ancestry field whatever its transcript says, so only a reparse can add it.
it('drops cached Claude rows once and leaves other agents alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-fork-repair-'))
  roots.push(root)
  const path = join(root, 'cache.sqlite')
  new SessionParseCacheDatabase(path).close()
  insertRows(path, ['claude', 'codex'])
  // A database written before this repair existed has no key for it.
  withDatabase(path, (db) => db.prepare('DELETE FROM meta WHERE key = ?').run(REPAIR_KEY))

  new SessionParseCacheDatabase(path).close()
  expect(rowPaths(path)).toEqual(['/codex.jsonl'])

  insertRows(path, ['claude'])
  new SessionParseCacheDatabase(path).close()
  expect(rowPaths(path)).toEqual(['/claude.jsonl', '/codex.jsonl'])
})
