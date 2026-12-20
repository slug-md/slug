import {execFileSync} from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const DEFAULT_ACTION_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

export function parseActionBoolean(raw, defaultValue, label) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return defaultValue
  }
  const lower = String(raw).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(lower)) return true
  if (['0', 'false', 'no', 'off'].includes(lower)) return false
  throw new Error(`Invalid boolean value "${raw}" for ${label}`)
}

export function writeGitHubOutput(outputFilePath, entries) {
  if (!outputFilePath) return
  const chunks = []
  for (const [key, rawVal] of Object.entries(entries)) {
    const value = String(rawVal ?? '')
    if (value.includes('\n') || value.includes('\r')) {
      const delimiter = `ghadelim_${crypto.randomBytes(16).toString('hex')}`
      chunks.push(`${key}<<${delimiter}\n${value}\n${delimiter}\n`)
    } else {
      chunks.push(`${key}=${value}\n`)
    }
  }
  fs.appendFileSync(outputFilePath, chunks.join(''), 'utf-8')
}

export function extractPnpmVersion(packageJsonPath) {
  const raw = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
  const packageManager = typeof raw.packageManager === 'string' ? raw.packageManager.trim() : ''
  const match = /^pnpm@([^\s+]+)/.exec(packageManager)
  if (match && match[1]) {
    return match[1]
  }
  const devEngineVersion = raw?.devEngines?.packageManager?.version
  if (
    raw?.devEngines?.packageManager?.name === 'pnpm' &&
    typeof devEngineVersion === 'string' &&
    devEngineVersion.trim()
  ) {
    return devEngineVersion.trim()
  }
  throw new Error(`Unable to determine pnpm version from ${packageJsonPath}`)
}

export function hashFileSha256(filePath) {
  const bytes = fs.readFileSync(filePath)
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

export function assertDraftPolicy(drafts, upload) {
  if (drafts && upload) {
    throw new Error('Draft previews cannot be uploaded to Pages. Set upload: false for a preview or remove drafts: true.')
  }
}

export function prepareActionEnvironment(env = process.env) {
  const actionRoot = path.resolve(env.GITHUB_ACTION_PATH?.trim() || DEFAULT_ACTION_ROOT)
  const workspaceDir = path.resolve(env.GITHUB_WORKSPACE?.trim() || process.cwd())
  const runnerTempDir = path.resolve(env.RUNNER_TEMP?.trim() || os.tmpdir())

  const pnpmVersion = extractPnpmVersion(path.join(actionRoot, 'package.json'))
  const lockfileHash = hashFileSha256(path.join(actionRoot, 'pnpm-lock.yaml'))

  const upload = parseActionBoolean(env.INPUT_UPLOAD, true, 'upload')
  const hasExplicitDrafts =
    env.INPUT_DRAFTS !== undefined && env.INPUT_DRAFTS !== null && String(env.INPUT_DRAFTS).trim() !== ''
  const drafts = hasExplicitDrafts ? (parseActionBoolean(env.INPUT_DRAFTS, false, 'drafts') ? 'true' : 'false') : ''

  assertDraftPolicy(drafts === 'true', upload)

  const rawContentDir = env.INPUT_CONTENT_DIR?.trim() || ''
  const contentDir = rawContentDir ? path.resolve(workspaceDir, rawContentDir) : workspaceDir
  if (!fs.existsSync(contentDir) || !fs.statSync(contentDir).isDirectory()) {
    throw new Error(`Content directory does not exist: ${contentDir}`)
  }

  const rawOutputDir = env.SLUG_OUTPUT_DIR?.trim() || ''
  const outputDir = rawOutputDir ? path.resolve(workspaceDir, rawOutputDir) : path.join(runnerTempDir, 'slug-pages')

  const baseUrlInput = env.INPUT_BASE_URL?.trim() || ''
  const shouldUpload = upload ? 'true' : 'false'
  const shouldConfigurePages = upload && baseUrlInput === '' ? 'true' : 'false'

  const outputs = {
    pnpm_version: pnpmVersion,
    lockfile_hash: lockfileHash,
    content_dir: contentDir,
    output_dir: outputDir,
    should_upload: shouldUpload,
    should_configure_pages: shouldConfigurePages,
    drafts,
  }

  if (env.GITHUB_OUTPUT?.trim()) {
    writeGitHubOutput(env.GITHUB_OUTPUT.trim(), outputs)
  }

  return outputs
}

function writePnpmStorePath(env = process.env) {
  const actionRoot = path.resolve(env.GITHUB_ACTION_PATH?.trim() || DEFAULT_ACTION_ROOT)
  const storePath = execFileSync('pnpm', ['store', 'path', '--silent'], {
    cwd: actionRoot,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
  if (!storePath) {
    throw new Error('Unable to resolve pnpm store path')
  }
  if (env.GITHUB_OUTPUT?.trim()) {
    writeGitHubOutput(env.GITHUB_OUTPUT.trim(), {path: storePath})
  }
  return storePath
}

function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false
  try {
    return fs.realpathSync(fileURLToPath(metaUrl)) === fs.realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isDirectExecution(import.meta.url)) {
  try {
    if (process.argv.includes('--pnpm-store')) {
      writePnpmStorePath(process.env)
    } else {
      prepareActionEnvironment(process.env)
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
}
