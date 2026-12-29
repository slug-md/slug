import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {VFile} from 'vfile'
import {matter} from 'vfile-matter'
import {expect, it, vi} from 'vitest'

function workflow(text: string) {
  const file = new VFile('---\n' + text + '\n---\n')
  matter(file, {yaml: {schema: 'core'}})
  return file.data.matter as {
    jobs: {deploy: {steps: [{id: string; uses: string}, {if: string; run: string}]}}
  }
}

const template = workflow(readFileSync(new URL('../../../packages/cli/pages.yml', import.meta.url), 'utf8'))
const [deploy, notify] = template.jobs.deploy.steps
const origin = 'https://community.example'
const endpoint = origin + '/api/deployments'
const issuer = 'https://runner.example/token?api-version=2.0'

it('scopes OIDC to deployment and documents the same optional, post-success step as the CLI', () => {
  const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8')
  const example = readme.split('## Publish an existing repository')[1]!.split('```yaml\n')[1]!.split('```')[0]!
  expect(workflow(example)).toEqual(template)
  expect(template).toMatchObject({
    permissions: {},
    jobs: {
      build: {permissions: {contents: 'read', pages: 'read'}},
      deploy: {environment: {name: 'github-pages'}, permissions: {pages: 'write', 'id-token': 'write'}},
    },
  })
  expect(JSON.stringify(template).match(/"id-token"/g)).toHaveLength(1)
  expect(deploy).toMatchObject({id: 'deployment', uses: 'actions/deploy-pages@v5'})
  expect(notify).toMatchObject({
    'continue-on-error': true,
    'timeout-minutes': 1,
    env: {SLUG_COMMUNITY_ORIGIN: '${{ vars.SLUG_COMMUNITY_ORIGIN }}'},
  })
  expect(notify.if).toBe(
    "success() && steps.deployment.outcome == 'success' && vars.SLUG_COMMUNITY_ORIGIN != '' && " +
      "github.ref_type == 'branch' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')",
  )
  expect(notify.run).not.toContain('${{')
})

// Exercise the exact inline Node program without runner credentials or network access.
async function run(fetch: typeof globalThis.fetch, target = origin) {
  const code = notify.run.match(/^node --input-type=module <<'NODE'\n([\s\S]+)\nNODE\n?$/)![1]
  const env = {
    SLUG_COMMUNITY_ORIGIN: target,
    ACTIONS_ID_TOKEN_REQUEST_URL: issuer,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-secret',
  }
  const warn = vi.fn()
  await runInNewContext('(async () => {\n' + code + '\n})()', {
    URL,
    AbortSignal,
    fetch,
    process: {env},
    console: {warn},
  })
  return warn.mock.calls
}

it('requests the exact audience and only sends the resulting ID token to Community in a bodyless POST', async () => {
  const calls: Request[] = []
  const warnings = await run(async (url, init) => {
    const request = new Request(url, init)
    calls.push(request)
    return calls.length === 1 ? Response.json({value: 'id-token'}) : new Response(null, {status: 202})
  })
  expect(warnings).toEqual([])
  expect(calls).toHaveLength(2)
  const [issue, post] = calls
  const expected = new URL(issuer)
  expected.searchParams.set('audience', endpoint)
  expect(issue).toMatchObject({url: expected.href, method: 'GET'})
  expect(issue!.headers.get('authorization')).toBe('Bearer runner-secret')
  expect(post).toMatchObject({url: endpoint, method: 'POST', body: null})
  expect(post!.headers.get('authorization')).toBe('Bearer id-token')
  for (const request of calls) {
    expect(request.redirect).toBe('error')
    expect(request.credentials).toBe('omit')
    expect(request.headers.has('cookie')).toBe(false)
  }
})

it('rejects non-origins and insecure destinations before requesting a token', async () => {
  const fetch = vi.fn()
  for (const url of [
    'http://community.example',
    origin + '/',
    origin + '/path',
    origin + '?q',
    'https://user@community.example',
  ]) {
    expect(await run(fetch, url)).toHaveLength(1)
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('fails softly without disclosing token or response text when either request fails', async () => {
  for (const response of [
    Response.json({}),
    Response.json({value: 'id-token'}, {status: 403}),
    new Response('secret'),
  ]) {
    const fetch = vi.fn(async () => response)
    expect(await run(fetch)).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  }
  for (const error of [new Error('id-token'), new Response('id-token', {status: 503})]) {
    const fetch = vi
      .fn(async () => {
        if (error instanceof Error) throw error
        return error
      })
      .mockResolvedValueOnce(Response.json({value: 'id-token'}))
    const warnings = await run(fetch)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(warnings).toHaveLength(1)
    expect(JSON.stringify(warnings)).not.toMatch(/runner-secret|id-token/)
  }
})
