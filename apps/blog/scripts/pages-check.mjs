import {pathToFileURL} from 'node:url'
import fs from 'node:fs'

export async function checkPages(env, request = fetch) {
  const {GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token, GITHUB_API_URL: api} = env
  const response = await request(`${api}/repos/${repo}/pages`, {
    headers: {Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json'},
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (response.status === 403) throw new Error('Grant the build job pages: read permission and run the workflow again.')
  if (!response.ok && response.status !== 404)
    throw new Error(`Could not read GitHub Pages settings (HTTP ${response.status}). Try again.`)
  if (response.ok && (await response.json()).build_type === 'workflow') return
  const reason = response.ok ? 'Branch publishing can overwrite your blog.' : 'GitHub Pages is unavailable.'
  throw new Error(
    `${reason} Open Settings → Pages → Source, select GitHub Actions, then re-run this workflow. No additional workflow is needed.`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkPages(process.env)
  } catch (err) {
    console.error('::error title=GitHub Pages setup::' + err.message)
    if (process.env.GITHUB_STEP_SUMMARY)
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## GitHub Pages setup\n\n' + err.message + '\n')
    process.exitCode = 1
  }
}
