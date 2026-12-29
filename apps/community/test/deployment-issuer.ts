// Local signing fixture for the Worker tests and the background sync benchmark.
// The Worker still fetches the pinned JWKS and verifies real RS256 signatures.
import {generateKeyPairSync} from 'node:crypto'
import {SignJWT, type JWTPayload} from 'jose'

export function deploymentIssuer(origin: string) {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048})
  const iss = 'https://token.actions.githubusercontent.com'
  const header = {alg: 'RS256', kid: 'fixture'}
  const jwks = {keys: [{...publicKey.export({format: 'jwk'}), ...header, use: 'sig'}]}
  const audience = origin + '/api/deployments'
  return {
    url: iss + '/.well-known/jwks',
    jwks,
    async issue(overrides: JWTPayload = {}) {
      const iat = Math.floor(Date.now() / 1000)
      const claims = {
        iss,
        aud: audience,
        iat,
        nbf: iat - 5,
        exp: iat + 300,
        sub: 'repo:writer/journal:environment:github-pages',
        repository: 'writer/journal',
        repository_id: '37',
        repository_owner: 'writer',
        repository_owner_id: '12',
        repository_visibility: 'public',
        run_id: '101',
        run_attempt: '1',
        environment: 'github-pages',
        event_name: 'push',
        ref_type: 'branch',
        ref: 'refs/heads/main',
        workflow_ref: 'writer/journal/.github/workflows/publish.yml@refs/heads/main',
        ...overrides,
      }
      return new SignJWT(claims).setProtectedHeader(header).sign(privateKey)
    },
  }
}
