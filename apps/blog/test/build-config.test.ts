import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'
import {resolveBuildConfig} from '../scripts/build-config'
import {resolveActionBuildConfig} from '../scripts/action-build'

const dirs: string[] = []
function settings() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slug-config-'))
  dirs.push(dir)
  return {SLUG_CONTENT_DIR: dir, SLUG_OUTPUT_DIR: path.join(dir, 'dist'), GITHUB_SHA: 'abc123'}
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, {recursive: true, force: true})
})

it.each([
  'git@github.com:Octo/journal.git',
  'https://github.com/Octo/journal',
  'ssh://git@github.com/Octo/journal.git',
])('matches the Action project prefix for %s', origin => {
  const env = settings()
  const git = (...args: string[]) => execFileSync('git', ['-C', env.SLUG_CONTENT_DIR, ...args])
  git('init', '-q')
  git('remote', 'add', 'origin', origin)
  const action = resolveActionBuildConfig({...env, GITHUB_REPOSITORY: 'Octo/journal'})
  expect(action.baseUrl).toBe('https://octo.github.io/journal')
  for (const mode of ['local', 'dev'] as const) {
    expect(resolveBuildConfig(env, mode)).toMatchObject({
      owner: action.owner,
      repo: action.repo,
      baseUrl: action.baseUrl,
      allowOfflineProfile: true,
    })
    expect(resolveBuildConfig({...env, GITHUB_REPOSITORY: 'octo/octo.github.io'}, mode).baseUrl).toBe(
      'https://octo.github.io',
    )
  }
  expect(() => resolveActionBuildConfig(env)).toThrow(/GITHUB_REPOSITORY/)
})

it('shares URL overrides and keeps previews opt-in', () => {
  const env = {...settings(), GITHUB_REPOSITORY: 'octo/journal'}
  fs.writeFileSync(path.join(env.SLUG_CONTENT_DIR, 'CNAME'), 'blog.example.org')
  for (const mode of ['local', 'dev', 'action'] as const) {
    expect(resolveBuildConfig(env, mode)).toMatchObject({baseUrl: 'https://blog.example.org', drafts: false})
  }
  fs.writeFileSync(path.join(env.SLUG_CONTENT_DIR, 'slug.yml'), 'baseUrl: https://example.com/notes\n')
  for (const mode of ['local', 'dev', 'action'] as const) {
    expect(resolveBuildConfig(env, mode).baseUrl).toBe('https://example.com/notes')
    expect(resolveBuildConfig({...env, SLUG_BASE_URL: 'https://override.example.org'}, mode).baseUrl).toBe(
      'https://override.example.org',
    )
  }
  expect(resolveBuildConfig(env, 'local', ['--drafts']).drafts).toBe(true)
})
