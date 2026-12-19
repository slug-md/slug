export function githubContext(env: Record<string, string | undefined>) {
  const fullName = env.GITHUB_REPOSITORY?.trim() || ''
  const [owner, repo] = fullName.includes('/') ? fullName.split('/', 2) : []
  return {
    owner: env.GITHUB_REPOSITORY_OWNER?.trim() || owner?.trim(),
    repo: repo?.trim(),
    sha: env.GITHUB_SHA?.trim(),
  }
}
