import {DEFAULT_CATEGORY, validCategory} from '@slug/contract'
import {DEFAULT_COMMENTS_ORIGIN} from '../src/build/comments-origin'
import type {RepoSiteConfig} from '../src/build/site-config'
import type {BuildConfig} from '../src/build/types'

type Decision = {enabled: boolean; warning?: string}

export async function detectComments(
  config: BuildConfig,
  settings: RepoSiteConfig,
  publicBuild: boolean,
  request = fetch,
): Promise<Decision> {
  const origin = config.commentsOrigin || settings.commentsOrigin
  const mode = config.comments ?? settings.comments ?? (origin ? true : 'auto')
  if (mode === false) return {enabled: false}
  // A custom service need not implement Slug's status endpoint.
  if (origin && origin !== DEFAULT_COMMENTS_ORIGIN) return {enabled: true}
  const category = config.discussionCategory || settings.discussionCategory || DEFAULT_CATEGORY
  if (!validCategory(category)) throw new Error('Invalid comments category. Use the GitHub Discussions category slug.')
  if (!publicBuild) return {enabled: mode === true}
  const url = new URL('/api/status/' + config.owner + '/' + config.repo, DEFAULT_COMMENTS_ORIGIN)
  url.searchParams.set('category', category)
  try {
    const response = await request(url, {signal: AbortSignal.timeout(5000), redirect: 'error'})
    if (!response.ok) throw new Error('Status unavailable')
    const status = await response.json()
    if (typeof status.enabled !== 'boolean') throw new Error('Invalid status')
    if (status.enabled) return {enabled: true}
    if (status.reason === 'category')
      return {
        enabled: false,
        warning: 'Comments skipped. Restore the discussion category or set comments.category to an existing slug.',
      }
    return mode === true
      ? {
          enabled: false,
          warning: 'Comments skipped. Enable Discussions and install Slug.md on this repository, then rebuild.',
        }
      : {enabled: false}
  } catch {
    return {
      enabled: false,
      warning: 'Slug.md did not confirm comment availability. Publishing without comments. Rebuild to retry.',
    }
  }
}
