import { execFileSync } from 'node:child_process'
import type { BuildDiagnostic } from './types'

export interface GitFileHistory {
  firstCommitSha: string
  firstCommitIso: string
  firstCommitAuthor: string
  latestCommitSha: string
  latestCommitIso: string
  ambiguousRename: boolean
}

export interface GitHistoryInspection {
  isGitRepo: boolean
  isShallow: boolean
  commitInstant: string | null
  files: Map<string, GitFileHistory>
}

const COMMIT_MARKER = '__SLUG_COMMIT__'
const FIELD_SEP = '\x1f'

function runGit(contentDir: string, args: string[]): { ok: true; stdout: string } | { ok: false; stderr: string } {
  try {
    const stdout = execFileSync('git', ['-C', contentDir, '-c', 'core.quotepath=false', ...args], {
      encoding: 'utf-8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, stdout }
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
        ? err.stderr
        : err instanceof Error
          ? err.message
          : String(err)
    return { ok: false, stderr }
  }
}

export function getContentCommitInstant(contentDir: string, sha: string): string | null {
  const res = runGit(contentDir, ['show', '-s', '--format=%cI', sha])
  if (!res.ok) return null
  const iso = res.stdout.trim()
  if (!iso) return null
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function parseIsoTrailingOffset(isoLine: string): string | null {
  const trimmed = isoLine.trim()
  if (!trimmed) return null
  if (trimmed.endsWith('Z') || trimmed.endsWith('z')) return 'UTC'
  const match = /([+-])(\d{2}):(\d{2})$/.exec(trimmed)
  if (!match) return null
  const hours = Number(match[2])
  const mins = Number(match[3])
  if (hours > 23 || mins > 59) return null
  if (hours === 0 && mins === 0) return 'UTC'
  return `${match[1]}${match[2]}:${match[3]}`
}

function scanRecentCommitOffsets(
  contentDir: string,
  args: string[],
): { nonZeroOffset: string | null; sawUtc: boolean } {
  const res = runGit(contentDir, args)
  if (!res.ok) return { nonZeroOffset: null, sawUtc: false }
  let sawUtc = false
  for (const line of res.stdout.split('\n')) {
    const offset = parseIsoTrailingOffset(line)
    if (!offset) continue
    if (offset === 'UTC') {
      sawUtc = true
    } else {
      return { nonZeroOffset: offset, sawUtc }
    }
  }
  return { nonZeroOffset: null, sawUtc }
}

/**
 * Infer the author's default UTC offset (e.g. "+08:00" or "-05:00", or "UTC") from recent
 * Git author timestamps (`%aI`). Prefers commits touching `posts/` and skips occasional
 * `+00:00`/`Z` GitHub web-UI edits when an authored non-zero offset is present nearby.
 */
export function inferGitTimezoneOffset(
  contentDir: string,
  sha = 'HEAD',
  sectionDirs: readonly string[] = ['posts'],
): string | null {
  const inside = runGit(contentDir, ['rev-parse', '--is-inside-work-tree'])
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return null
  }

  const targetRef = sha.trim() || 'HEAD'
  const dirs = sectionDirs.length > 0 ? sectionDirs : ['posts']
  const postsOffsets = scanRecentCommitOffsets(contentDir, ['log', '-n', '20', '--format=%aI', targetRef, '--', ...dirs])
  if (postsOffsets.nonZeroOffset) {
    return postsOffsets.nonZeroOffset
  }

  const repoOffsets = scanRecentCommitOffsets(contentDir, ['log', '-n', '10', '--format=%aI', targetRef])
  if (repoOffsets.nonZeroOffset) {
    return repoOffsets.nonZeroOffset
  }

  if (postsOffsets.sawUtc || repoOffsets.sawUtc) {
    return 'UTC'
  }
  return null
}

export function inspectGitHistorySinglePass(
  contentDir: string,
  sha: string,
  targetSourcePaths: readonly string[],
): GitHistoryInspection {
  const inside = runGit(contentDir, ['rev-parse', '--is-inside-work-tree'])
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return {
      isGitRepo: false,
      isShallow: false,
      commitInstant: null,
      files: new Map(),
    }
  }

  const shallowRes = runGit(contentDir, ['rev-parse', '--is-shallow-repository'])
  const isShallow = shallowRes.ok && shallowRes.stdout.trim() === 'true'
  const commitInstant = getContentCommitInstant(contentDir, sha)

  if (targetSourcePaths.length === 0 || isShallow) {
    return {
      isGitRepo: true,
      isShallow,
      commitInstant,
      files: new Map(),
    }
  }

  // Keep repository-relative paths so renames across the content root are visible.
  const prefix = runGit(contentDir, ['rev-parse', '--show-prefix'])
  if (!prefix.ok) throw new Error(prefix.stderr)
  const repoPrefix = prefix.stdout.trimEnd()
  const logRes = runGit(contentDir, [
    'log',
    '--name-status',
    '--no-relative',
    '-M',
    `--format=${COMMIT_MARKER}${FIELD_SEP}%H${FIELD_SEP}%cI${FIELD_SEP}%an`,
    sha,
  ])

  if (!logRes.ok) {
    return {
      isGitRepo: true,
      isShallow,
      commitInstant,
      files: new Map(),
    }
  }

  // Map active repo-relative path -> set of original target source paths currently tracking it
  const activeByPath = new Map<string, Set<string>>()
  for (const target of targetSourcePaths) {
    const normalized = (repoPrefix + target).normalize('NFC')
    activeByPath.set(normalized, new Set([target]))
  }

  const historyByTarget = new Map<string, GitFileHistory>()
  const lines = logRes.stdout.split('\n')

  let currentSha = ''
  let currentIso = ''
  let currentAuthor = ''

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    if (!line) continue

    if (line.startsWith(`${COMMIT_MARKER}${FIELD_SEP}`)) {
      const parts = line.split(FIELD_SEP)
      currentSha = parts[1] ?? ''
      const parsedDate = parts[2] ? new Date(parts[2]) : null
      currentIso = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : ''
      currentAuthor = parts[3] ?? ''
      continue
    }

    if (!currentSha || !currentIso) continue

    const cols = line.split('\t')
    const status = cols[0] ?? ''
    if (!status) continue

    const rename = status.startsWith('R')
    const copy = status.startsWith('C')
    const filePath = cols[rename || copy ? 2 : 1]?.normalize('NFC')
    if (!filePath) continue
    const targets = activeByPath.get(filePath)
    if (!targets) continue

    // Walking backwards, a deletion separates an untracked replacement from
    // the old document. An addition or copy is the last commit we should record.
    if (status === 'D') {
      activeByPath.delete(filePath)
      continue
    }
    for (const target of targets) {
      const prev = historyByTarget.get(target)
      if (prev) {
        prev.firstCommitSha = currentSha
        prev.firstCommitIso = currentIso
        prev.firstCommitAuthor = currentAuthor
      } else {
        historyByTarget.set(target, {
          firstCommitSha: currentSha,
          firstCommitIso: currentIso,
          firstCommitAuthor: currentAuthor,
          latestCommitSha: currentSha,
          latestCommitIso: currentIso,
          ambiguousRename: false,
        })
      }
    }

    if (rename) {
      const oldPath = cols[1]!.normalize('NFC')
      const previous = activeByPath.get(oldPath) ?? new Set<string>()
      activeByPath.delete(filePath)
      for (const target of targets) {
        if (previous.has(target)) historyByTarget.get(target)!.ambiguousRename = true
        previous.add(target)
      }
      activeByPath.set(oldPath, previous)
    } else if (status === 'A' || copy) {
      activeByPath.delete(filePath)
    }
  }

  return {
    isGitRepo: true,
    isShallow: false,
    commitInstant,
    files: historyByTarget,
  }
}

export function buildMissingGitDateDiagnostic(params: {
  file: string
  field: 'published' | 'modified'
  isGitRepo: boolean
  isShallow: boolean
  ambiguousRename?: boolean
}): BuildDiagnostic {
  if (params.ambiguousRename) {
    return {
      file: params.file,
      field: params.field,
      code: 'AMBIGUOUS_GIT_RENAME',
      message: `Rename history for "${params.file}" is ambiguous; supply an explicit "${params.field}" timestamp in front matter`,
    }
  }
  if (params.isShallow) {
    return {
      file: params.file,
      field: params.field,
      code: 'SHALLOW_GIT_HISTORY',
      message: `Cannot infer "${params.field}" from a shallow Git checkout; configure actions/checkout with "fetch-depth: 0" or supply an explicit "${params.field}" timestamp in front matter`,
    }
  }
  if (!params.isGitRepo) {
    return {
      file: params.file,
      field: params.field,
      code: 'MISSING_GIT_HISTORY',
      message: `Content directory is not a Git repository; supply an explicit "${params.field}" timestamp in front matter`,
    }
  }
  return {
    file: params.file,
    field: params.field,
    code: 'UNTRACKED_OR_NO_HISTORY',
    message: `No Git commit history found for "${params.file}" at the target SHA (file may be untracked); commit the file or supply an explicit "${params.field}" timestamp in front matter`,
  }
}
