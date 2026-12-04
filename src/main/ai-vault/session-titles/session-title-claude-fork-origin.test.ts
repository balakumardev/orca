import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readAiVaultSessionTitlesFromFiles,
  type AiVaultSessionTitleCache,
  type CachedAiVaultSessionTitle
} from './session-title-file-reader'

const ORIGIN = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const BRANCH = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
const CLEARED = 'cccccccc-3333-4333-8333-cccccccccccc'
const BRANCH_OF_BRANCH = 'dddddddd-4444-4444-8444-dddddddddddd'
const UNRELATED = 'eeeeeeee-5555-4555-8555-eeeeeeeeeeee'
const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

type Hop = { id: string; via: string; started?: string }

// Record shapes captured from Claude Code 2.1.336: `/branch` copies the conversation first and
// writes `derived-from` after it; `/clear` repeats the ancestry of the session it replaced.
function transcript(id: string, title: string, hops: Hop[]): string {
  const turn = (type: 'user' | 'assistant', text: string) =>
    JSON.stringify({
      type,
      sessionId: id,
      cwd: '/repo/app',
      timestamp: '2026-12-04T10:00:00.000Z',
      message: { role: type, content: text }
    })
  return `${[
    turn('user', 'Reply with the single word OK'),
    turn('assistant', 'OK'),
    JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: id }),
    JSON.stringify({
      type: 'derived-from',
      v: 1,
      sessionId: id,
      sessions: hops.map((hop) => ({ type: 'claude_code_session', ...hop }))
    })
  ].join('\n')}\n`
}

async function writeTranscripts(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'orca-fork-title-'))
  roots.push(root)
  for (const [id, body] of Object.entries(files)) {
    await writeFile(join(root, `${id}.jsonl`), body)
  }
  return root
}

async function titlesOf(files: Record<string, string>, ask: string) {
  const root = await writeTranscripts(files)
  const result = await readAiVaultSessionTitlesFromFiles([
    { agent: 'claude', sessionId: ask, transcriptPath: join(root, `${ask}.jsonl`) }
  ])
  return result.titles.map(({ title, kind }) => ({ title, kind }))
}

const origin = transcript(ORIGIN, 'Probe Origin', [{ id: 'parent', via: 'subprocess' }])
const branch = transcript(BRANCH, 'Reply with the single word OK (Branch)', [
  { id: ORIGIN, via: 'branch' },
  { id: ORIGIN, via: 'fork' }
])

type ForkCase = { name: string; ask: string; files: Record<string, string> }

describe('Claude session titles of a forked conversation', () => {
  it.each<ForkCase>([
    { name: 'the fork itself', ask: BRANCH, files: { [ORIGIN]: origin, [BRANCH]: branch } },
    {
      name: 'a /clear after the fork, whose ancestors arrive in another order',
      ask: CLEARED,
      files: {
        [ORIGIN]: origin,
        [BRANCH]: branch,
        [CLEARED]: transcript(CLEARED, 'Reply with the single word OK (Branch)', [
          { id: BRANCH, via: 'clear' },
          { id: ORIGIN, via: 'fork' },
          { id: ORIGIN, via: 'branch' }
        ])
      }
    },
    {
      name: 'a fork of a fork',
      ask: BRANCH_OF_BRANCH,
      files: {
        [ORIGIN]: origin,
        [BRANCH]: transcript(BRANCH, 'one (Branch)', [{ id: ORIGIN, via: 'fork' }]),
        [BRANCH_OF_BRANCH]: transcript(BRANCH_OF_BRANCH, 'one (Branch) (Branch)', [
          { id: BRANCH, via: 'fork' },
          { id: ORIGIN, via: 'fork' }
        ])
      }
    }
  ])('shows the name its origin had for $name', async ({ ask, files }) => {
    expect(await titlesOf(files, ask)).toEqual([{ title: 'Probe Origin', kind: 'named' }])
  })

  it('keeps its own title when the origin cannot be read or the session was only cleared', async () => {
    expect(await titlesOf({ [BRANCH]: branch }, BRANCH)).toEqual([
      { title: 'Reply with the single word OK (Branch)', kind: 'named' }
    ])
    expect(
      await titlesOf(
        {
          [ORIGIN]: origin,
          [UNRELATED]: transcript(UNRELATED, 'Own name', [
            { id: ORIGIN, via: 'clear' },
            { id: 'parent', via: 'subprocess' }
          ])
        },
        UNRELATED
      )
    ).toEqual([{ title: 'Own name', kind: 'named' }])
  })

  // A restored or sleeping tab asks by session id alone; it must not get the fork's own name back.
  it('answers a request that carries only the session id with the origin name too', async () => {
    const root = await writeTranscripts({ [ORIGIN]: origin, [BRANCH]: branch })
    const entries = new Map<string, CachedAiVaultSessionTitle>()
    const cache: AiVaultSessionTitleCache = {
      get: ({ agent, sessionId }) => entries.get(`${agent}\0${sessionId}`) ?? null,
      set: (title) => void entries.set(`${title.agent}\0${title.sessionId}`, title)
    }
    await readAiVaultSessionTitlesFromFiles(
      [{ agent: 'claude', sessionId: BRANCH, transcriptPath: join(root, `${BRANCH}.jsonl`) }],
      { cache }
    )

    const byId = await readAiVaultSessionTitlesFromFiles([{ agent: 'claude', sessionId: BRANCH }], {
      cache
    })

    expect(byId.titles.map(({ title, kind }) => ({ title, kind }))).toEqual([
      { title: 'Probe Origin', kind: 'named' }
    ])
  })
})
