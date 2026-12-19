import {expect, it, vi} from 'vitest'
import {detectComments} from '../scripts/detect-comments'
import {checkPages} from '../scripts/pages-check.mjs'
import {loadRepositorySiteConfig} from '../src/build/site-config'

const config = {owner: 'octo', repo: 'blog', sha: 'HEAD', contentDir: '.', outputDir: 'out'}
it('only checks the hosted service for public, opted-in or automatic builds', async () => {
  const request = vi.fn(async () => Response.json({enabled: true}))
  for (const input of ['comments: auto', 'comments: {enabled: auto}']) {
    const settings = loadRepositorySiteConfig('.', input)
    expect(settings.diagnostics).toEqual([])
    expect(settings.config.comments).toBe('auto')
    expect(await detectComments(config, settings.config, false, request)).toEqual({enabled: false})
  }
  expect(await detectComments(config, {comments: false}, true, request)).toEqual({enabled: false})
  expect(await detectComments(config, {commentsOrigin: 'https://comments.example.org'}, true, request)).toEqual({
    enabled: true,
  })
  expect(request).not.toHaveBeenCalled()
  expect(await detectComments(config, {}, true, request)).toEqual({enabled: true})
  expect(request).toHaveBeenCalledWith(
    new URL('https://comments.slug.md/api/status/octo/blog?category=general'),
    expect.anything(),
  )
  request.mockResolvedValueOnce(Response.json({enabled: false}))
  expect(await detectComments(config, {}, true, request)).toEqual({enabled: false})
  for (const response of [Response.json({enabled: false, reason: 'category'}), new Response('', {status: 503})]) {
    request.mockResolvedValueOnce(response)
    expect(await detectComments(config, {}, true, request)).toMatchObject({enabled: false, warning: expect.any(String)})
  }
  request.mockRejectedValueOnce(new Error('timeout'))
  expect(await detectComments(config, {}, true, request)).toMatchObject({enabled: false, warning: expect.any(String)})
})

it('blocks competing Pages publishers and explains how to enable Pages', async () => {
  const check = (response: Response) => checkPages(process.env, async () => response)
  await expect(check(Response.json({build_type: 'workflow'}))).resolves.toBeUndefined()
  await expect(check(Response.json({build_type: 'legacy'}))).rejects.toThrow('Branch publishing')
  await expect(check(new Response('', {status: 404}))).rejects.toThrow('Settings → Pages')
  await expect(check(new Response('', {status: 403}))).rejects.toThrow('pages: read')
})
