import {validCommunityOwner, validCommunityRepo} from '@slug/contract'
import {createRemoteJWKSet, errors, jwtVerify, type JWTPayload} from 'jose'
import {HttpError} from '../src/model'
import type {Env} from './index'

const issuer = 'https://token.actions.githubusercontent.com'
// Pin the key source. jose caches successful reads per isolate and limits
// refreshes for unknown keys. No credentials or publisher URLs go to GitHub.
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'), {timeoutDuration: 4000})
const unauthorized = () => new HttpError(401, 'Invalid GitHub Pages deployment token.')

function id(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw unauthorized()
  return Number(value)
}

function deployment(claims: JWTPayload, audience: string) {
  const {repository, repository_owner: owner, ref, workflow_ref: workflow} = claims
  const repoId = id(claims.repository_id)
  const ownerId = id(claims.repository_owner_id)
  const run = id(claims.run_id) + '/' + id(claims.run_attempt)
  if (typeof repository !== 'string' || !validCommunityOwner(owner)) throw unauthorized()
  const repo = repository.slice(owner.length + 1)
  if (
    !validCommunityRepo(repo) ||
    repository !== owner + '/' + repo ||
    claims.repository_visibility !== 'public' ||
    claims.aud !== audience ||
    claims.environment !== 'github-pages' ||
    (claims.event_name !== 'push' && claims.event_name !== 'workflow_dispatch') ||
    claims.ref_type !== 'branch' ||
    typeof ref !== 'string' ||
    !/^refs\/heads\/\S+$/.test(ref) ||
    typeof workflow !== 'string' ||
    !workflow.startsWith(repository + '/.github/workflows/') ||
    !workflow.endsWith('@' + ref) ||
    !/^[^/@]+\.ya?ml$/.test(workflow.slice((repository + '/.github/workflows/').length, -ref.length - 1)) ||
    !Number.isSafeInteger(claims.iat)
  )
    throw unauthorized()
  // GitHub issues both legacy and immutable repository subjects.
  const immutable = owner + '@' + ownerId + '/' + repo + '@' + repoId
  if (
    claims.sub !== 'repo:' + repository + ':environment:github-pages' &&
    claims.sub !== 'repo:' + immutable + ':environment:github-pages'
  )
    throw unauthorized()
  return {repoId, ownerId, repo, owner, run, issued: claims.iat!}
}

async function verify(token: string, audience: string) {
  try {
    const {payload} = await jwtVerify(token, keys, {
      algorithms: ['RS256'],
      issuer,
      audience,
      requiredClaims: ['sub', 'iat', 'nbf', 'exp'],
      maxTokenAge: 600,
      clockTolerance: 5,
    })
    return deployment(payload, audience)
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (
      error instanceof errors.JOSEError &&
      !['ERR_JOSE_GENERIC', 'ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID'].includes(error.code)
    )
      throw unauthorized()
    throw new HttpError(503, 'GitHub deployment verification is unavailable.')
  }
}

export async function notifyDeployment(request: Request, env: Env) {
  const origin = env.DEPLOYMENT_ORIGIN
  // Never derive the expected audience from the Host header or a token.
  if (!origin || !origin.startsWith('https://') || new URL(request.url).origin !== origin)
    throw new HttpError(404, 'Not found.')
  if (request.method !== 'POST') throw new HttpError(405, 'Unsupported method.')
  const audience = origin + '/api/deployments'
  const invalid = new HttpError(400, 'Expected an empty deployment notification.')
  if (request.url !== audience || request.headers.has('Cookie')) throw invalid
  // workerd exposes a stream even for a zero-length POST. Reject nonempty
  // bodies at the first chunk without buffering publisher-controlled content.
  if (request.body) {
    const reader = request.body.getReader()
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      if (value.byteLength) {
        await reader.cancel()
        throw invalid
      }
    }
  }
  const auth = request.headers.get('Authorization')
  if (!auth || auth.length > 16384 || !auth.startsWith('Bearer ')) throw unauthorized()
  const {repoId, ownerId, owner, repo, run, issued} = await verify(auth.slice(7), audience)

  // A signed job may wake only an existing connection at this host. Keep the
  // earliest due time, coalesce retries and fence off any pre-deploy snapshot.
  // Respond identically for unknown, disconnected, queued and replayed runs.
  await env.DB.prepare(
    `
    UPDATE blog_sources SET deployment_at=?1, deployment_run=?2, next_check=min(next_check, ?3),
      revision=?4, failures=0, lease_until=0
    WHERE repo_id=?5 AND author_id=?6 AND community_origin=?7
      AND author_login=?8 COLLATE NOCASE AND repo=?9 COLLATE NOCASE
      AND (deployment_at IS NULL OR deployment_at < ?1) AND deployment_run IS NOT ?2
  `,
  )
    .bind(issued, run, Date.now(), crypto.randomUUID(), repoId, ownerId, origin, owner, repo)
    .run()
}
