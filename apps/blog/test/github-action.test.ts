import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {inferDefaultPagesBaseUrl, resolveActionBuildConfig, runActionBuild} from '../scripts/action-build'
import {prepareActionEnvironment, writeGitHubOutput} from '../scripts/action-prepare.mjs'
import {emitGitHubActionsDiagnostics, formatDiagnosticAnnotation} from '../scripts/github-actions-diagnostics'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'
import {LazyMermaidRenderer} from '../src/build/mermaid'
import {BuildDiagnosticsError} from '../src/build/types'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const PREPARE_SCRIPT = path.join(REPO_ROOT, 'apps', 'blog', 'scripts', 'action-prepare.mjs')
const ACTION_YML_PATH = path.join(REPO_ROOT, 'action.yml')

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function parseSimpleGitHubOutputs(raw: string): Record<string, string> {
  const result: Record<string, string> = {}
  const lines = raw.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!line) continue
    const delimMatch = /^([^=<]+)<<(.+)$/.exec(line)
    if (delimMatch) {
      const key = delimMatch[1]!
      const delim = delimMatch[2]!
      const collected: string[] = []
      i += 1
      while (i < lines.length && lines[i] !== delim) {
        collected.push(lines[i]!)
        i += 1
      }
      result[key] = collected.join('\n')
      continue
    }
    const eqIndex = line.indexOf('=')
    if (eqIndex !== -1) {
      result[line.slice(0, eqIndex)] = line.slice(eqIndex + 1)
    }
  }
  return result
}

const SAMPLE_PROFILE: RawGitHubProfilePayload = {
  user: {
    login: 'octo',
    name: 'Octo Cat',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    url: 'https://github.com/octo',
  },
  pinnedItems: [],
  repositories: [],
  repositoryLicense: null,
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('GitHub Action · composite action.yml invariants', () => {
  it('declares composite steps safely without shell expression injection or workspace-bound cache traps', () => {
    const raw = fs.readFileSync(ACTION_YML_PATH, 'utf-8')
    expect(raw).toContain('using: composite')
    expect(raw.split('- name: Upload Pages artifact')[1]).toContain(
      "if: steps.prepare.outputs.should_upload == 'true' && steps.prepare.outputs.drafts != 'true'",
    )

    const inputsSection = raw.split(/\ninputs:\n/)[1]?.split(/\noutputs:\n/)[0] ?? ''
    for (const inputName of [
      'content-dir:',
      'base-url:',
      'timezone:',
      'lang:',
      'title:',
      'license:',
      'comments-origin:',
      'discussion-category:',
      'drafts:',
      'upload:',
      'github-token:',
    ]) {
      expect(inputsSection).toContain(`  ${inputName}`)
    }

    for (const removedInput of [
      '  output-dir:',
      '  node-version:',
      '  license-name:',
      '  license-url:',
      '  comments:',
    ]) {
      expect(inputsSection).not.toContain(removedInput)
    }

    for (const outputName of ['path:', 'base-url:', 'total-posts:']) {
      expect(raw).toContain(`  ${outputName}`)
    }

    // Never use hashFiles() or setup-node cache-dependency-path on github.action_path (both fail outside GITHUB_WORKSPACE)
    expect(raw).not.toContain('hashFiles(')
    expect(raw).not.toContain('cache-dependency-path:')

    // Inspect each step block: `uses:` must never pair with `working-directory:`, and `run:` must never interpolate `${{ ... }}`
    const stepsSection = raw.split(/\n {2}steps:\n/)[1] ?? ''
    const stepBlocks = stepsSection.split(/\n {4}- /)
    expect(stepBlocks.length).toBeGreaterThanOrEqual(8)

    for (const block of stepBlocks) {
      if (/\buses:/.test(block)) {
        expect(block).not.toMatch(/\bworking-directory:/)
      }
      const runMatch = /\brun:\s*(.+)/.exec(block)
      if (runMatch) {
        expect(runMatch[1]).not.toContain('${{')
      }
    }
  })
})

describe('GitHub Action · action-prepare.mjs', () => {
  it('resolves workspace-relative paths, lockfile hash, and configure-pages gating cleanly', () => {
    const workspace = makeTempDir('slug-action-ws-')
    const runnerTemp = makeTempDir('slug-action-tmp-')
    const contentSubdir = path.join(workspace, 'site')
    fs.mkdirSync(contentSubdir, {recursive: true})
    const outputFile = path.join(runnerTemp, 'github-output.txt')

    const prepared = prepareActionEnvironment({
      GITHUB_ACTION_PATH: REPO_ROOT,
      GITHUB_WORKSPACE: workspace,
      RUNNER_TEMP: runnerTemp,
      GITHUB_OUTPUT: outputFile,
      INPUT_CONTENT_DIR: 'site',
      INPUT_BASE_URL: '',
      INPUT_UPLOAD: 'true',
      INPUT_DRAFTS: '',
    })

    expect(prepared.pnpm_version).toBe('12.26.0')
    expect(prepared.lockfile_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(prepared.content_dir).toBe(path.resolve(contentSubdir))
    expect(prepared.output_dir).toBe(path.join(path.resolve(runnerTemp), 'slug-pages'))
    expect(prepared.should_upload).toBe('true')
    expect(prepared.should_configure_pages).toBe('true')
    expect(prepared.drafts).toBe('')

    const parsedFile = parseSimpleGitHubOutputs(fs.readFileSync(outputFile, 'utf-8'))
    expect(parsedFile).toEqual(prepared)

    // When base-url is explicitly set, configure-pages is skipped while upload stays enabled
    const withBaseOverride = prepareActionEnvironment({
      GITHUB_ACTION_PATH: REPO_ROOT,
      GITHUB_WORKSPACE: workspace,
      RUNNER_TEMP: runnerTemp,
      INPUT_BASE_URL: 'https://blog.example.com',
      INPUT_UPLOAD: 'true',
    })
    expect(withBaseOverride.should_upload).toBe('true')
    expect(withBaseOverride.should_configure_pages).toBe('false')

    // When upload is false (e.g. pull_request check), both configure-pages and upload are skipped
    const dryRun = prepareActionEnvironment({
      GITHUB_ACTION_PATH: REPO_ROOT,
      GITHUB_WORKSPACE: workspace,
      RUNNER_TEMP: runnerTemp,
      INPUT_UPLOAD: 'false',
      INPUT_DRAFTS: 'true',
      SLUG_OUTPUT_DIR: 'preview-out',
    })
    expect(dryRun.should_upload).toBe('false')
    expect(dryRun.should_configure_pages).toBe('false')
    expect(dryRun.drafts).toBe('true')
    expect(dryRun.output_dir).toBe(path.join(path.resolve(workspace), 'preview-out'))
  })

  it.each(['true', 'yes', 'on', '1'])('rejects draft uploads (%s) before writing any step outputs', drafts => {
    const workspace = makeTempDir('slug-draft-policy-')
    const output = path.join(workspace, 'step-output')
    for (const upload of [undefined, '', 'true', 'on']) {
      expect(() =>
        prepareActionEnvironment({
          GITHUB_ACTION_PATH: REPO_ROOT,
          GITHUB_WORKSPACE: workspace,
          GITHUB_OUTPUT: output,
          INPUT_UPLOAD: upload,
          INPUT_DRAFTS: drafts,
        }),
      ).toThrow('upload: false')
    }
    expect(fs.existsSync(output)).toBe(false)
  })

  it('requires explicit non-upload mode even when invoking the action builder directly', async () => {
    const root = makeTempDir('slug-draft-direct-')
    const env = {
      SLUG_CONTENT_DIR: root,
      SLUG_OUTPUT_DIR: path.join(root, 'pages'),
      GITHUB_REPOSITORY: 'octo/journal',
      SLUG_DRAFTS: 'true',
    }
    for (const upload of [undefined, 'true', '']) {
      await expect(runActionBuild({...env, SLUG_UPLOAD: upload})).rejects.toThrow('upload: false')
    }
    expect(() => resolveActionBuildConfig({...env, SLUG_UPLOAD: 'false', SLUG_PUBLIC_BUILD: 'true'})).toThrow(
      'upload: false',
    )
    expect(resolveActionBuildConfig({...env, SLUG_UPLOAD: 'false'}).drafts).toBe(true)
    expect(resolveActionBuildConfig({...env, SLUG_DRAFTS: 'false', SLUG_UPLOAD: 'true'}).drafts).toBe(false)
    expect(fs.readdirSync(root)).toEqual([])
  })

  it.each(['slug.yml', 'slug.yaml', 'slug.json', 'inline'])(
    'rejects draft admission in %s even with a false Action override',
    async source => {
      const root = makeTempDir('slug-draft-settings-')
      if (source !== 'inline')
        fs.writeFileSync(path.join(root, source), source === 'slug.json' ? '{"drafts":false}' : 'drafts: true\n')
      await expect(
        runActionBuild(
          {
            GITHUB_REPOSITORY: 'octo/journal',
            SLUG_CONTENT_DIR: root,
            SLUG_OUTPUT_DIR: path.join(root, 'pages'),
            SLUG_UPLOAD: 'true',
            SLUG_DRAFTS: 'false',
            SLUG_INLINE_CONFIG: source === 'inline' ? 'drafts: true' : undefined,
          },
          {rawProfileFixture: SAMPLE_PROFILE},
        ),
      ).rejects.toThrow('Remove "drafts" from site settings')
      expect(fs.existsSync(path.join(root, 'pages'))).toBe(false)
    },
  )

  it('protects unrelated files in the derived preview directory', async () => {
    const root = makeTempDir('slug-draft-output-')
    const out = path.join(root, 'pages')
    fs.mkdirSync(out + '-drafts')
    const sentinel = path.join(out + '-drafts', 'index.html')
    fs.writeFileSync(sentinel, 'Existing site')
    await expect(
      runActionBuild(
        {
          SLUG_CONTENT_DIR: root,
          SLUG_OUTPUT_DIR: out,
          GITHUB_REPOSITORY: 'octo/journal',
          SLUG_UPLOAD: 'false',
          SLUG_DRAFTS: 'true',
        },
        {rawProfileFixture: SAMPLE_PROFILE},
      ),
    ).rejects.toThrow('Refusing to overwrite')
    expect(fs.readFileSync(sentinel, 'utf8')).toBe('Existing site')
  })

  it('isolates a draft preview from the next release in the same workspace', async () => {
    const root = makeTempDir('slug-draft-run-')
    const out = path.join(root, 'pages')
    const env = {
      SLUG_CONTENT_DIR: root,
      SLUG_OUTPUT_DIR: out,
      GITHUB_REPOSITORY: 'octo/journal',
      SLUG_COMMENTS_ORIGIN: 'https://comments.example.org',
    }
    fs.mkdirSync(path.join(root, 'posts'))
    fs.mkdirSync(path.join(root, 'docs'))
    fs.writeFileSync(path.join(root, 'slug.yml'), 'sections: {docs: tree}\n')
    fs.writeFileSync(path.join(root, 'docs/index.md'), '# Manual')
    fs.writeFileSync(path.join(root, 'docs/secret.md'), '---\ndraft: true\n---\n# Private chapter')
    fs.writeFileSync(
      path.join(root, 'posts/wip.md'),
      '---\ndraft: true\ncomments: true\naliases: [/unreleased]\npublished: 2026-01-01\nmodified: 2026-01-01\n---\n# Private story',
    )
    const preview = await runActionBuild(
      {...env, SLUG_UPLOAD: 'false', SLUG_DRAFTS: 'true'},
      {rawProfileFixture: SAMPLE_PROFILE},
    )
    expect(preview.outputs.path).toBe(out + '-drafts')
    expect(fs.existsSync(out)).toBe(false)
    expect(fs.existsSync(path.join(preview.outputs.path, 'posts/wip.html'))).toBe(true)
    expect(fs.readFileSync(path.join(preview.outputs.path, 'comments.json'), 'utf8')).not.toContain('wip')

    const release = await runActionBuild({...env, SLUG_UPLOAD: 'true'}, {rawProfileFixture: SAMPLE_PROFILE})
    expect(release.outputs.path).toBe(out)
    expect(release.outputs.total_posts).toBe('0')
    const indexed = (dir: string) =>
      JSON.parse(fs.readFileSync(path.join(dir, '__slug_search/pagefind-entry.json'), 'utf8')).languages.en.page_count
    expect(indexed(preview.outputs.path)).toBe(3)
    expect(indexed(out)).toBe(1)
    for (const file of ['posts/wip.html', 'posts/wip.txt', 'docs/secret.html', 'docs/secret.txt', 'unreleased.html']) {
      expect(fs.existsSync(path.join(out, file))).toBe(false)
    }
    for (const file of [
      'index.html',
      'index.txt',
      'posts/index.html',
      'docs/index.html',
      '__slug_search/pagefind-entry.json',
      'feed.xml',
      'sitemap.xml',
      'comments.json',
    ]) {
      expect(fs.readFileSync(path.join(out, file), 'utf8')).not.toMatch(
        /Private chapter|Private story|\/posts\/wip|\/docs\/secret/,
      )
    }
  }, 120000)

  it('executes on bare Node via CLI (both prepare and --pnpm-store modes) and frames multiline outputs safely', () => {
    const workspace = makeTempDir('slug-action-cli-ws-')
    const runnerTemp = makeTempDir('slug-action-cli-tmp-')
    const prepOut = path.join(runnerTemp, 'prep.out')
    const storeOut = path.join(runnerTemp, 'store.out')

    execFileSync(process.execPath, [PREPARE_SCRIPT], {
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: REPO_ROOT,
        GITHUB_WORKSPACE: workspace,
        RUNNER_TEMP: runnerTemp,
        GITHUB_OUTPUT: prepOut,
      },
      stdio: 'pipe',
    })
    const prepMap = parseSimpleGitHubOutputs(fs.readFileSync(prepOut, 'utf-8'))
    expect(prepMap.content_dir).toBe(path.resolve(workspace))
    expect(prepMap.pnpm_version).toBe('12.26.0')

    execFileSync(process.execPath, [PREPARE_SCRIPT, '--pnpm-store'], {
      env: {
        ...process.env,
        GITHUB_ACTION_PATH: REPO_ROOT,
        GITHUB_OUTPUT: storeOut,
      },
      stdio: 'pipe',
    })
    const storeMap = parseSimpleGitHubOutputs(fs.readFileSync(storeOut, 'utf-8'))
    expect(storeMap.path).toBeTruthy()

    const multiOut = path.join(runnerTemp, 'multi.out')
    writeGitHubOutput(multiOut, {note: 'first line\nsecond line'})
    expect(parseSimpleGitHubOutputs(fs.readFileSync(multiOut, 'utf-8')).note).toBe('first line\nsecond line')
  })

  it('fails fast on invalid boolean inputs or missing content directories', () => {
    const workspace = makeTempDir('slug-action-err-')
    expect(() =>
      prepareActionEnvironment({
        GITHUB_ACTION_PATH: REPO_ROOT,
        GITHUB_WORKSPACE: workspace,
        INPUT_UPLOAD: 'not-a-bool',
      }),
    ).toThrow(/Invalid boolean value/)

    expect(() =>
      prepareActionEnvironment({
        GITHUB_ACTION_PATH: REPO_ROOT,
        GITHUB_WORKSPACE: workspace,
        INPUT_CONTENT_DIR: 'does-not-exist',
      }),
    ).toThrow(/Content directory does not exist/)
  })
})

describe('GitHub Action · action-build.ts, annotations & DOM-free Mermaid v13', () => {
  it('resolves base URL precedence across explicit input, configure-pages output, personal repos, and project repos', () => {
    expect(inferDefaultPagesBaseUrl('Octo', 'octo.github.io')).toBe('https://octo.github.io')
    expect(inferDefaultPagesBaseUrl('Octo', 'journal')).toBe('https://octo.github.io/journal')
    expect(inferDefaultPagesBaseUrl('Octo', 'journal', '/custom-path/')).toBe('https://octo.github.io/custom-path')

    const fromPages = resolveActionBuildConfig({
      SLUG_CONTENT_DIR: '/tmp/content',
      SLUG_OUTPUT_DIR: '/tmp/out',
      GITHUB_REPOSITORY: 'octo/journal',
      GITHUB_SHA: 'deadbeef',
      PAGES_BASE_URL: 'https://notes.example.com',
    })
    expect(fromPages.baseUrl).toBe('https://notes.example.com')
    expect(fromPages.sha).toBe('deadbeef')
    expect(fromPages.owner).toBe('octo')
    expect(fromPages.repo).toBe('journal')

    const explicitWins = resolveActionBuildConfig({
      SLUG_CONTENT_DIR: '/tmp/content',
      SLUG_OUTPUT_DIR: '/tmp/out',
      GITHUB_REPOSITORY: 'octo/journal',
      INPUT_BASE_URL: 'https://override.example.com',
      PAGES_BASE_URL: 'https://notes.example.com',
    })
    expect(explicitWins.baseUrl).toBe('https://override.example.com')

    const dryRunFallback = resolveActionBuildConfig({
      SLUG_CONTENT_DIR: '/tmp/content',
      SLUG_OUTPUT_DIR: '/tmp/out',
      GITHUB_REPOSITORY: 'Octo/journal',
    })
    expect(dryRunFallback.baseUrl).toBe('https://octo.github.io/journal')
  })

  it('builds a verified Pages artifact end-to-end without touching GITHUB_WORKSPACE and writes GITHUB_OUTPUT', async () => {
    const contentDir = makeTempDir('slug-action-e2e-content-')
    const runnerTemp = makeTempDir('slug-action-e2e-temp-')
    const outDir = path.join(runnerTemp, 'slug-pages')
    const ghOutput = path.join(runnerTemp, 'build-output.txt')

    fs.mkdirSync(path.join(contentDir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(contentDir, 'posts', 'hello-actions.md'),
      '---\ntitle: Hello Actions\npublished: 2026-12-01\nmodified: 2026-12-02\n---\n# Hello Actions\n\nDeployed via composite action.\n',
    )

    const beforeWorkspaceEntries = fs.readdirSync(contentDir)

    const {outputs} = await runActionBuild(
      {
        SLUG_CONTENT_DIR: contentDir,
        SLUG_OUTPUT_DIR: outDir,
        GITHUB_REPOSITORY: 'octo/journal',
        // Inherited HTTP custom domain from actions/configure-pages must normalize to https://
        PAGES_BASE_URL: 'http://blog.example.com/notes',
        GITHUB_SHA: 'deadbeef',
        SLUG_LANG: 'zh-CN',
        SLUG_TITLE: 'Octo Journal',
        // Single-knob comments-origin automatically enables embedded comments
        SLUG_COMMENTS_ORIGIN: 'https://comments.example.com',
        SLUG_DISCUSSION_CATEGORY: 'blog-comments',
        GITHUB_OUTPUT: ghOutput,
      },
      {rawProfileFixture: SAMPLE_PROFILE},
    )

    expect(outputs).toEqual({
      path: path.resolve(outDir),
      base_url: 'https://blog.example.com/notes',
      total_posts: '1',
    })
    expect(parseSimpleGitHubOutputs(fs.readFileSync(ghOutput, 'utf-8'))).toEqual(outputs)
    expect(fs.readdirSync(contentDir)).toEqual(beforeWorkspaceEntries)

    const postHtml = fs.readFileSync(path.join(outDir, 'posts', 'hello-actions.html'), 'utf-8')
    expect(postHtml).toContain('lang="zh-CN"')
    expect(postHtml).toContain('<title>Hello Actions · Octo Journal</title>')
    expect(postHtml).toContain('href="https://blog.example.com/notes/posts/hello-actions"')
    expect(postHtml).toContain('https://comments.example.com/thread/')
  }, 60_000)

  it('formats escaped GitHub Actions ::error annotations for BuildDiagnosticsError', () => {
    const annotation = formatDiagnosticAnnotation({
      file: 'posts/a,b:c%1.md',
      field: 'front-matter',
      code: 'INVALID_FRONT_MATTER',
      message: 'Line 1 100%\nLine 2\r',
      line: 3,
      endLine: 4,
      column: 2,
      endColumn: 9,
    })
    expect(annotation).toBe(
      '::error title=INVALID_FRONT_MATTER,file=posts/a%2Cb%3Ac%251.md,line=3,endLine=4,col=2,endColumn=9::front-matter: Line 1 100%25%0ALine 2%0D',
    )

    const lines: string[] = []
    const err = new BuildDiagnosticsError([
      {code: 'SHALLOW_GIT_HISTORY', file: 'posts/p.md', message: 'Use fetch-depth: 0'},
    ])
    expect(emitGitHubActionsDiagnostics(err, l => lines.push(l))).toBe(true)
    expect(lines).toEqual(['::error title=SHALLOW_GIT_HISTORY,file=posts/p.md::Use fetch-depth: 0'])
    expect(emitGitHubActionsDiagnostics(new Error('generic'), l => lines.push(l))).toBe(false)
  })

  it('renders light and dark Mermaid v13 diagrams natively in Node without launching a browser', async () => {
    const renderer = new LazyMermaidRenderer()
    expect(renderer.launchCount).toBe(0)
    expect(renderer.renderCount).toBe(0)

    const rendered = await renderer.renderLightDark('flowchart LR\n  A[Source] --> B[Pages]')
    expect(renderer.launchCount).toBe(1)
    expect(renderer.renderCount).toBe(1)
    expect(rendered.lightSvg).toContain('<svg')
    expect(rendered.lightSvg).toContain('data-mermaid-version="13.')
    for (const svg of [rendered.lightSvg, rendered.darkSvg]) {
      expect(svg).toMatch(/^<svg\b[^>]* data-processed="true"/)
    }
    expect(rendered.lightSvg).toContain('>Source<')
    expect(rendered.lightSvg).not.toContain('<foreignObject')
    expect(rendered.darkSvg).toContain('<svg')
    expect(rendered.darkSvg).not.toBe(rendered.lightSvg)

    await renderer.close()
  })
})
