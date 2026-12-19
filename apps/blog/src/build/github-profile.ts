import fs from 'node:fs'
import type { Root as MdastRoot } from 'mdast'
import { Octokit } from 'octokit'
import remarkGemoji from 'remark-gemoji'
import {
  BuildDiagnosticsError,
  type LicenseRecord,
  type ProfileRecord,
  type ProfileStatusRecord,
  type ProjectRecord,
  type ShowcaseRecord,
  type SocialAccountProvider,
  type SocialAccountRecord,
} from './types'

export interface RawGitHubLicense {
  name?: string | null
  spdxId?: string | null
  spdx_id?: string | null
  url?: string | null
}

export interface RawGitHubRepoNode {
  visibility?: string
  __typename?: string | null
  id: string | number
  name: string
  url?: string
  html_url?: string
  isPrivate?: boolean
  private?: boolean
  isFork?: boolean
  fork?: boolean
  parent?: {
    nameWithOwner?: string
    full_name?: string
    url?: string
    html_url?: string
  } | null
  description?: string | null
  primaryLanguage?: {
    name: string
    color?: string | null
  } | null
  language?: string | null
  stargazerCount?: number
  stargazers_count?: number
  forkCount?: number
  forks_count?: number
  licenseInfo?: RawGitHubLicense | null
  license?: RawGitHubLicense | null
  repositoryTopics?: {
    nodes?: Array<{ topic?: { name?: string | null } | null } | null> | null
  } | null
  topics?: string[] | null
  updatedAt?: string
  updated_at?: string
}

export interface RawGitHubUserStatus {
  emoji?: string | null
  emojiHTML?: string | null
  message?: string | null
  indicatesLimitedAvailability?: boolean | null
  busy?: boolean | null
  expiresAt?: string | null
  organization?: { id?: string | null; login?: string | null } | null
}

export interface RawGitHubSocialAccount {
  provider?: string | null
  displayName?: string | null
  url?: string | null
}

export interface RawGitHubProfileReadme {
  repo?: string | null
  isPrivate?: boolean | null
  defaultBranch?: string | null
  filename?: string | null
  path?: string | null
  url?: string | null
  markdown?: string | null
  text?: string | null
}

export interface RawGitHubProfilePayload {
  user: {
    login: string
    name?: string | null
    pronouns?: string | null
    avatarUrl?: string
    avatar_url?: string
    bio?: string | null
    url?: string
    html_url?: string
    company?: string | null
    location?: string | null
    websiteUrl?: string | null
    blog?: string | null
    email?: string | null
    twitterUsername?: string | null
    twitter_username?: string | null
    status?: RawGitHubUserStatus | null
    socialAccounts?:
      | { nodes?: Array<RawGitHubSocialAccount | null> | null }
      | Array<RawGitHubSocialAccount | null>
      | null
    social_accounts?: Array<RawGitHubSocialAccount | null> | null
  }
  socialAccounts?: Array<RawGitHubSocialAccount | null> | null
  pinnedItems?: Array<RawGitHubRepoNode | { __typename?: string | null; [key: string]: unknown } | null> | null
  repositories: Array<RawGitHubRepoNode | null>
  repositoryLicense?: RawGitHubLicense | null
  profileReadme?: RawGitHubProfileReadme | null
}

export interface RawNormalizedProfileReadme {
  owner: string
  repo: string
  branch: string
  filename: string
  url: string
  markdown: string
}

export interface NormalizedGitHubData {
  profile: ProfileRecord
  showcase: ShowcaseRecord
  repositories: ProjectRecord[]
  license: LicenseRecord | null
  profileReadme: RawNormalizedProfileReadme | null
}

export function normalizeWebsiteUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    // Reject non-http(s) schemes such as javascript:
    return null
  }
  return `https://${trimmed}`
}

function normalizeLicense(raw: RawGitHubLicense | null | undefined): LicenseRecord | null {
  if (!raw || !raw.name) return null
  const name = raw.name.trim()
  if (!name) return null
  const spdxId = (raw.spdxId ?? raw.spdx_id ?? null)?.trim() || null
  if (spdxId === 'NOASSERTION' && name.toLowerCase() === 'other') {
    return null
  }
  const url = raw.url?.trim() || null
  return { name, spdxId, url }
}

function normalizeRepoNode(raw: RawGitHubRepoNode | null | undefined): ProjectRecord | null {
  if (!raw) return null
  if (raw.__typename && raw.__typename !== 'Repository') return null
  const isPrivate = raw.isPrivate ?? raw.private ?? false
  if (isPrivate || (raw.visibility && raw.visibility.toUpperCase() !== 'PUBLIC')) return null

  const id = String(raw.id)
  const name = raw.name?.trim()
  const url = (raw.html_url ?? raw.url ?? '').trim()
  if (!id || !name || !url) return null

  const isFork = Boolean(raw.isFork ?? raw.fork ?? false)
  let parent: ProjectRecord['parent'] = null
  if (isFork && raw.parent) {
    const parentName = (raw.parent.nameWithOwner ?? raw.parent.full_name ?? '').trim()
    const parentUrl = (raw.parent.url ?? raw.parent.html_url ?? '').trim()
    if (parentName && parentUrl) {
      parent = { nameWithOwner: parentName, url: parentUrl }
    }
  }

  const primaryLanguage = raw.primaryLanguage?.name
    ? { name: raw.primaryLanguage.name, color: raw.primaryLanguage.color ?? null }
    : raw.language
      ? { name: raw.language, color: null }
      : null

  const topicSet = new Set<string>()
  if (Array.isArray(raw.topics)) {
    for (const t of raw.topics) {
      if (typeof t === 'string' && t.trim()) topicSet.add(t.trim())
    }
  }
  if (raw.repositoryTopics?.nodes) {
    for (const node of raw.repositoryTopics.nodes) {
      const t = node?.topic?.name?.trim()
      if (t) topicSet.add(t)
    }
  }

  return {
    id,
    name,
    url,
    isPrivate: false,
    isFork,
    parent,
    description: raw.description?.trim() || null,
    primaryLanguage,
    stargazerCount: Number(raw.stargazerCount ?? raw.stargazers_count ?? 0),
    forkCount: Number(raw.forkCount ?? raw.forks_count ?? 0),
    license: normalizeLicense(raw.licenseInfo ?? raw.license),
    topics: Array.from(topicSet),
    updatedAt: (raw.updatedAt ?? raw.updated_at ?? new Date(0).toISOString()).trim(),
  }
}

const GEMOJI_TRANSFORM = remarkGemoji()

const KNOWN_SOCIAL_PROVIDERS = new Set<SocialAccountProvider>([
  'BLUESKY',
  'FACEBOOK',
  'GENERIC',
  'HOMETOWN',
  'INSTAGRAM',
  'LINKEDIN',
  'MASTODON',
  'NPM',
  'REDDIT',
  'THREADS',
  'TWITCH',
  'TWITTER',
  'YOUTUBE',
])

function replaceGemojiShortcodes(text: string): string {
  if (!text.includes(':')) return text
  const tree: MdastRoot = {
    type: 'root',
    children: [{ type: 'paragraph', children: [{ type: 'text', value: text }] }],
  }
  GEMOJI_TRANSFORM(tree)
  const para = tree.children[0]
  if (!para || para.type !== 'paragraph') return text
  return para.children.map((node) => ('value' in node && typeof node.value === 'string' ? node.value : '')).join('')
}

function extractUnicodeFromEmojiHtml(emojiHtml: string | null | undefined): string | null {
  if (!emojiHtml) return null
  const stripped = emojiHtml
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return stripped || null
}

function resolveStatusEmoji(rawEmoji: string | null | undefined, emojiHtml: string | null | undefined): string | null {
  const trimmed = rawEmoji?.trim() || ''
  if (trimmed) {
    if (/^:[a-zA-Z0-9_+-]+:$/.test(trimmed)) {
      const converted = replaceGemojiShortcodes(trimmed)
      if (converted !== trimmed) return converted
      const fromHtml = extractUnicodeFromEmojiHtml(emojiHtml)
      if (fromHtml) return fromHtml
      if (trimmed.toLowerCase() === ':octocat:') return ':octocat:'
      return null
    }
    if (/^[a-zA-Z0-9_+-]+$/.test(trimmed)) {
      const wrapped = `:${trimmed}:`
      const converted = replaceGemojiShortcodes(wrapped)
      if (converted !== wrapped) return converted
      const fromHtml = extractUnicodeFromEmojiHtml(emojiHtml)
      if (fromHtml) return fromHtml
      if (trimmed.toLowerCase() === 'octocat') return ':octocat:'
      return null
    }
    return trimmed
  }
  return extractUnicodeFromEmojiHtml(emojiHtml)
}

function normalizeUserStatus(
  rawStatus: RawGitHubUserStatus | null | undefined,
  nowMs: number,
): ProfileStatusRecord | null {
  if (!rawStatus) return null
  // Exclude organization-scoped private statuses
  if (rawStatus.organization !== null && rawStatus.organization !== undefined) {
    return null
  }
  if (rawStatus.expiresAt) {
    const expiresMs = Date.parse(rawStatus.expiresAt)
    if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) {
      return null
    }
  }

  const emoji = resolveStatusEmoji(rawStatus.emoji, rawStatus.emojiHTML)
  const rawMessage = rawStatus.message?.replace(/\s+/g, ' ').trim() || ''
  const message = rawMessage ? replaceGemojiShortcodes(rawMessage) : null
  const busy = Boolean(rawStatus.indicatesLimitedAvailability ?? rawStatus.busy ?? false)

  if (!emoji && !message && !busy) {
    return null
  }

  return { emoji, message, busy }
}

function inferProviderFromUrl(parsed: URL): SocialAccountProvider {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.twitter.com')) return 'TWITTER'
  if (host === 'bsky.app' || host.endsWith('.bsky.app')) return 'BLUESKY'
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'LINKEDIN'
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) return 'INSTAGRAM'
  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') return 'YOUTUBE'
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) return 'TWITCH'
  if (host === 'reddit.com' || host.endsWith('.reddit.com')) return 'REDDIT'
  if (host === 'threads.net' || host === 'threads.com') return 'THREADS'
  if (host === 'facebook.com' || host.endsWith('.facebook.com')) return 'FACEBOOK'
  if (host === 'npmjs.com' || host.endsWith('.npmjs.com')) return 'NPM'
  return 'GENERIC'
}

function resolveSocialProvider(rawProvider: string | null | undefined, parsedUrl: URL): SocialAccountProvider {
  const upper = rawProvider?.trim().toUpperCase() as SocialAccountProvider | undefined
  if (upper && KNOWN_SOCIAL_PROVIDERS.has(upper) && upper !== 'GENERIC') {
    return upper
  }
  return inferProviderFromUrl(parsedUrl)
}

function deriveSocialDisplayName(provider: SocialAccountProvider, parsed: URL): string {
  const cleanPath = decodeURIComponent(parsed.pathname).replace(/^\/+|\/+$/g, '')
  const segments = cleanPath ? cleanPath.split('/') : []
  const first = segments[0] ?? ''

  switch (provider) {
    case 'TWITTER': {
      const handle = first.replace(/^@/, '')
      return handle ? `@${handle}` : parsed.host
    }
    case 'BLUESKY': {
      if (first === 'profile' && segments[1]) {
        const handle = segments[1].replace(/^@/, '')
        return `@${handle}`
      }
      return first ? `@${first.replace(/^@/, '')}` : parsed.host
    }
    case 'MASTODON':
    case 'HOMETOWN': {
      if (first.startsWith('@') && first.length > 1) {
        return `${first}@${parsed.host}`
      }
      if (first === 'users' && segments[1]) {
        return `@${segments[1].replace(/^@/, '')}@${parsed.host}`
      }
      break
    }
    case 'LINKEDIN': {
      if ((first === 'in' || first === 'company' || first === 'school') && segments[1]) {
        return `${first}/${segments[1]}`
      }
      if (cleanPath) return cleanPath
      break
    }
    case 'YOUTUBE': {
      if (first.startsWith('@')) return first
      if (cleanPath) return cleanPath
      break
    }
    case 'REDDIT': {
      if ((first === 'user' || first === 'u') && segments[1]) {
        return `u/${segments[1]}`
      }
      if (first === 'r' && segments[1]) {
        return `r/${segments[1]}`
      }
      break
    }
    case 'THREADS': {
      if (first) {
        return first.startsWith('@') ? first : `@${first}`
      }
      break
    }
    case 'INSTAGRAM':
    case 'TWITCH':
    case 'FACEBOOK': {
      if (first) return first.replace(/^@/, '')
      break
    }
    case 'NPM': {
      if (first.startsWith('~')) return first
      if (first === 'settings' && segments[1]) return `~${segments[1]}`
      if (cleanPath) return cleanPath
      break
    }
    case 'GENERIC':
      break
  }

  return cleanPath ? `${parsed.host}/${cleanPath}` : parsed.host
}

function canonicalSocialKey(parsed: URL): string {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const pathPart = parsed.pathname.replace(/\/+$/, '').toLowerCase()
  return `${host}${pathPart}${parsed.search}`
}

function normalizeSocialAccounts(raw: RawGitHubProfilePayload): SocialAccountRecord[] {
  const u = raw.user
  const rawList: Array<RawGitHubSocialAccount | null> = []

  if (Array.isArray(u.socialAccounts)) {
    rawList.push(...u.socialAccounts)
  } else if (u.socialAccounts?.nodes) {
    rawList.push(...u.socialAccounts.nodes)
  }
  if (Array.isArray(u.social_accounts)) {
    rawList.push(...u.social_accounts)
  }
  if (Array.isArray(raw.socialAccounts)) {
    rawList.push(...raw.socialAccounts)
  }

  const seenKeys = new Set<string>()
  const twitterHandles = new Set<string>()
  const accounts: SocialAccountRecord[] = []

  for (const item of rawList) {
    if (!item?.url) continue
    const normalizedUrl = normalizeWebsiteUrl(item.url)
    if (!normalizedUrl) continue

    let parsed: URL
    try {
      parsed = new URL(normalizedUrl)
    } catch {
      continue
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      continue
    }

    const dedupeKey = canonicalSocialKey(parsed)
    if (seenKeys.has(dedupeKey)) continue
    seenKeys.add(dedupeKey)

    const provider = resolveSocialProvider(item.provider, parsed)
    const displayName = item.displayName?.trim() || deriveSocialDisplayName(provider, parsed)
    accounts.push({
      provider,
      displayName,
      url: normalizedUrl,
    })

    if (provider === 'TWITTER') {
      const seg = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0]?.replace(/^@/, '').toLowerCase()
      if (seg) twitterHandles.add(seg)
    }
  }

  const rawTwitter = (u.twitterUsername ?? u.twitter_username ?? '').trim().replace(/^@/, '')
  if (rawTwitter && !twitterHandles.has(rawTwitter.toLowerCase())) {
    const fallbackUrl = `https://x.com/${encodeURIComponent(rawTwitter)}`
    const parsed = new URL(fallbackUrl)
    const dedupeKey = canonicalSocialKey(parsed)
    if (!seenKeys.has(dedupeKey)) {
      seenKeys.add(dedupeKey)
      accounts.push({
        provider: 'TWITTER',
        displayName: `@${rawTwitter}`,
        url: fallbackUrl,
      })
    }
  }

  return accounts
}

export function normalizeGitHubProfilePayload(
  raw: RawGitHubProfilePayload,
  options?: { licenseOverride?: LicenseRecord | null; now?: Date },
): NormalizedGitHubData {
  const u = raw.user
  const login = u.login.trim()
  const nowMs = (options?.now ?? new Date()).getTime()
  const profile: ProfileRecord = {
    login,
    name: u.name?.trim() || null,
    pronouns: u.pronouns?.trim() || null,
    avatarUrl: (u.avatarUrl ?? u.avatar_url ?? `https://github.com/${login}.png`).trim(),
    bio: u.bio?.trim() || null,
    url: (u.url ?? u.html_url ?? `https://github.com/${login}`).trim(),
    company: u.company?.trim() || null,
    location: u.location?.trim() || null,
    websiteUrl: normalizeWebsiteUrl(u.websiteUrl ?? u.blog),
    email: u.email?.trim() || null,
    status: normalizeUserStatus(u.status, nowMs),
    socialAccounts: normalizeSocialAccounts(raw),
  }

  // Filter private repos, deduplicate by ID, sort by stars desc then name asc
  const repoMap = new Map<string, ProjectRecord>()
  for (const rawNode of raw.repositories) {
    const normalized = normalizeRepoNode(rawNode)
    if (!normalized) continue
    if (!repoMap.has(normalized.id)) {
      repoMap.set(normalized.id, normalized)
    }
  }

  const repositories = Array.from(repoMap.values()).sort((a, b) => {
    if (b.stargazerCount !== a.stargazerCount) {
      return b.stargazerCount - a.stargazerCount
    }
    const lowerCmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en')
    if (lowerCmp !== 0) return lowerCmp
    return a.name.localeCompare(b.name, 'en')
  })

  // Filter pinnedItems to public Repository nodes only, deduplicated
  const pinnedSeen = new Set<string>()
  const pinnedItems: ProjectRecord[] = []
  for (const node of raw.pinnedItems ?? []) {
    const normalized = normalizeRepoNode(node as RawGitHubRepoNode | null)
    if (!normalized || pinnedSeen.has(normalized.id)) continue
    pinnedSeen.add(normalized.id)
    pinnedItems.push(normalized)
    if (pinnedItems.length >= 6) break
  }

  let showcase: ShowcaseRecord
  if (pinnedItems.length > 0) {
    showcase = { mode: 'pinned', items: pinnedItems }
  } else if (repositories.length > 0) {
    showcase = { mode: 'popular', items: repositories.slice(0, 6) }
  } else {
    showcase = { mode: 'empty', items: [] }
  }

  const license = options?.licenseOverride ?? normalizeLicense(raw.repositoryLicense)
  const profileReadme = normalizeProfileReadme(raw.profileReadme, login)

  return {
    profile,
    showcase,
    repositories,
    license,
    profileReadme,
  }
}

function normalizeProfileReadme(
  raw: RawGitHubProfileReadme | null | undefined,
  login: string,
): RawNormalizedProfileReadme | null {
  if (!raw || raw.isPrivate === true) return null

  const repo = (raw.repo?.trim() || login).trim()
  if (!repo || repo.toLowerCase() !== login.toLowerCase()) {
    return null
  }

  const rawPath = (raw.path ?? raw.filename ?? 'README.md').trim().replace(/^\/+/, '')
  if (!rawPath || rawPath.includes('/') || !/^readme\.md$/i.test(rawPath)) {
    return null
  }

  const markdown = raw.markdown ?? raw.text ?? ''
  if (typeof markdown !== 'string' || markdown.trim().length === 0) {
    return null
  }

  const branch = raw.defaultBranch?.trim() || 'HEAD'
  const fallbackUrl =
    branch !== 'HEAD'
      ? `https://github.com/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/blob/${branch
          .split('/')
          .map(encodeURIComponent)
          .join('/')}/${encodeURIComponent(rawPath)}`
      : `https://github.com/${encodeURIComponent(login)}/${encodeURIComponent(repo)}`
  const url = normalizeWebsiteUrl(raw.url) ?? fallbackUrl

  return {
    owner: login,
    repo,
    branch,
    filename: rawPath,
    url,
    markdown,
  }
}

const REPO_FIELDS_FRAGMENT = `
  __typename
  id
  name
  url
  isPrivate
  visibility
  isFork
  parent {
    nameWithOwner
    url
  }
  description
  primaryLanguage {
    name
    color
  }
  stargazerCount
  forkCount
  licenseInfo {
    name
    spdxId
    url
  }
  repositoryTopics(first: 10) {
    nodes {
      topic {
        name
      }
    }
  }
  updatedAt
`

const PROFILE_FIRST_PAGE_WITH_PINS_QUERY = `
  query ProfileWithPins($login: String!, $owner: String!, $repo: String!) {
    user: repositoryOwner(login: $login) {
      login
      avatarUrl
      url
      ... on Organization {
        name
        bio: description
        location
        websiteUrl
      }
      ... on User {
        name
        pronouns
        bio
        company
        location
        websiteUrl
        email
        twitterUsername
        status {
          emoji
          emojiHTML
          message
          indicatesLimitedAvailability
          expiresAt
          organization {
            id
          }
        }
        socialAccounts(first: 10) {
          nodes {
            provider
            displayName
            url
          }
        }
      }
      ... on ProfileOwner {
        pinnedItems(first: 6) {
          nodes {
            __typename
            ... on Repository {
              ${REPO_FIELDS_FRAGMENT}
            }
          }
        }
      }
      repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, orderBy: { field: STARGAZERS, direction: DESC }) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ${REPO_FIELDS_FRAGMENT}
        }
      }
    }
    repository(owner: $owner, name: $repo) {
      licenseInfo {
        name
        spdxId
        url
      }
    }
  }
`

const PROFILE_REPOS_NEXT_PAGE_QUERY = `
  query ReposPage($login: String!, $cursor: String!) {
    user: repositoryOwner(login: $login) {
      repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, privacy: PUBLIC, orderBy: { field: STARGAZERS, direction: DESC }) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ${REPO_FIELDS_FRAGMENT}
        }
      }
    }
  }
`

const PROFILE_README_QUERY = `
  query ProfileReadme($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      name
      url
      isPrivate
      defaultBranchRef {
        name
      }
      object(expression: "HEAD:") {
        ... on Tree {
          entries {
            name
            type
            object {
              ... on Blob {
                text
                isBinary
              }
            }
          }
        }
      }
    }
  }
`

export interface OctokitLike {
  graphql: <T = unknown>(query: string, variables?: Record<string, unknown>) => Promise<T>
  rest: {
    users: {
      getByUsername: (params: { username: string }) => Promise<{ data: Record<string, unknown> }>
      listSocialAccountsForUser?: (params: {
        username: string
        per_page?: number
      }) => Promise<{ data: Array<{ provider?: string | null; url?: string | null }> }>
    }
    repos: {
      listForUser: (params: Record<string, unknown>) => Promise<{ data: Array<Record<string, unknown>> }>
      get: (params: { owner: string; repo: string }) => Promise<{ data: Record<string, unknown> }>
      getReadme?: (params: { owner: string; repo: string }) => Promise<{ data: Record<string, unknown> }>
    }
  }
  paginate: <T = unknown>(route: unknown, params?: Record<string, unknown>) => Promise<T[]>
}

function findPublicProfileRepository(
  repositories: Array<(RawGitHubRepoNode & { default_branch?: string | null }) | null>,
  login: string,
): { name: string; defaultBranch?: string | null } | null {
  const target = login.trim().toLowerCase()
  if (!target) return null
  for (const node of repositories) {
    if (!node) continue
    if (node.__typename && node.__typename !== 'Repository') continue
    if (node.isPrivate ?? node.private ?? false) continue
    const name = node.name?.trim()
    if (name && name.toLowerCase() === target) {
      return { name, defaultBranch: node.default_branch ?? null }
    }
  }
  return null
}

function extractBranchFromGitHubFileUrl(
  rawUrl: string | null | undefined,
  filePath: string,
  mode: 'blob' | 'raw',
): string | null {
  if (!rawUrl || !filePath) return null
  try {
    const parsed = new URL(rawUrl)
    const segments = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const expectedTail = filePath.split('/').filter(Boolean)
    const prefixLen = mode === 'blob' ? 3 : 2
    if (mode === 'blob' && segments[2] !== 'blob') return null
    if (segments.length <= prefixLen + expectedTail.length) return null
    const tail = segments.slice(segments.length - expectedTail.length)
    if (tail.join('/').toLowerCase() !== expectedTail.join('/').toLowerCase()) return null
    const branch = segments.slice(prefixLen, segments.length - expectedTail.length).join('/')
    return branch || null
  } catch {
    return null
  }
}

async function fetchProfileReadmeViaGraphQL(
  client: OctokitLike,
  owner: string,
  repoName: string,
): Promise<RawGitHubProfileReadme | null> {
  type ProfileReadmeResponse = {
    repository?: {
      name?: string | null
      url?: string | null
      isPrivate?: boolean | null
      defaultBranchRef?: { name?: string | null } | null
      object?: {
        entries?: Array<{
          name?: string | null
          type?: string | null
          object?: {
            text?: string | null
            isBinary?: boolean | null
          } | null
        } | null> | null
      } | null
    } | null
  }

  const data = await client.graphql<ProfileReadmeResponse>(PROFILE_README_QUERY, {
    owner,
    name: repoName,
  })
  const repo = data.repository
  if (!repo || repo.isPrivate) return null

  const entries = (repo.object?.entries ?? []).filter(
    (entry): entry is { name: string; type: string; object: { text: string; isBinary?: boolean | null } } =>
      Boolean(
        entry &&
          entry.type === 'blob' &&
          typeof entry.name === 'string' &&
          /^readme\.md$/i.test(entry.name) &&
          entry.object &&
          !entry.object.isBinary &&
          typeof entry.object.text === 'string',
      ),
  )

  if (entries.length === 0) return null

  const matched =
    entries.find((e) => e.name === 'README.md') ??
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))[0]!

  const defaultBranch = repo.defaultBranchRef?.name?.trim() || null
  const repoUrl = repo.url?.trim() || `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo.name || repoName)}`
  const fileUrl = defaultBranch
    ? `${repoUrl}/blob/${defaultBranch.split('/').map(encodeURIComponent).join('/')}/${encodeURIComponent(matched.name)}`
    : repoUrl

  return {
    repo: repo.name?.trim() || repoName,
    isPrivate: Boolean(repo.isPrivate),
    defaultBranch,
    filename: matched.name,
    path: matched.name,
    url: fileUrl,
    markdown: matched.object.text,
  }
}

async function fetchProfileReadmeViaRest(
  client: OctokitLike,
  owner: string,
  repoName: string,
  defaultBranchHint?: string | null,
): Promise<RawGitHubProfileReadme | null> {
  if (!client.rest.repos.getReadme) return null
  try {
    const res = await client.rest.repos.getReadme({ owner, repo: repoName })
    const data = res.data
    const rawPath = typeof data.path === 'string' ? data.path : typeof data.name === 'string' ? data.name : ''
    const filename = typeof data.name === 'string' ? data.name : rawPath
    const encoding = typeof data.encoding === 'string' ? data.encoding : ''
    const rawContent = typeof data.content === 'string' ? data.content : ''
    const markdown =
      encoding === 'base64' ? Buffer.from(rawContent.replace(/\s+/g, ''), 'base64').toString('utf-8') : rawContent

    const htmlUrl = typeof data.html_url === 'string' ? data.html_url : null
    const downloadUrl = typeof data.download_url === 'string' ? data.download_url : null
    const defaultBranch =
      defaultBranchHint?.trim() ||
      extractBranchFromGitHubFileUrl(htmlUrl, rawPath, 'blob') ||
      extractBranchFromGitHubFileUrl(downloadUrl, rawPath, 'raw') ||
      null

    return {
      repo: repoName,
      isPrivate: false,
      defaultBranch,
      filename,
      path: rawPath,
      url: htmlUrl,
      markdown,
    }
  } catch {
    // Optional profile README lookup; omit cleanly if the repository has no README or is unavailable
    return null
  }
}

function isPinnedItemsUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  if (/pinnedItems/i.test(msg)) return true
  if (/Resource not accessible by integration/i.test(msg)) return true
  if (err && typeof err === 'object' && 'errors' in err && Array.isArray((err as { errors?: unknown[] }).errors)) {
    const errors = (err as { errors: Array<{ message?: string; path?: unknown[]; type?: string }> }).errors
    return errors.some(
      (e) =>
        (Array.isArray(e.path) && e.path.includes('pinnedItems')) ||
        (typeof e.message === 'string' &&
          (/pinnedItems/i.test(e.message) || /Resource not accessible by integration/i.test(e.message))),
    )
  }
  return false
}

async function fetchViaRestFallback(
  client: OctokitLike,
  owner: string,
  repo: string,
): Promise<RawGitHubProfilePayload> {
  const userRes = await client.rest.users.getByUsername({ username: owner })
  const allRepos = await client.paginate<RawGitHubRepoNode>(client.rest.repos.listForUser, {
    username: owner,
    type: 'owner',
    per_page: 100,
  })

  let socialAccounts: RawGitHubSocialAccount[] = []
  if (client.rest.users.listSocialAccountsForUser) {
    try {
      const socialRes = await client.rest.users.listSocialAccountsForUser({
        username: owner,
        per_page: 100,
      })
      if (Array.isArray(socialRes.data)) {
        socialAccounts = socialRes.data
      }
    } catch {
      // Optional REST social accounts lookup; fall back cleanly to twitter_username if unavailable
    }
  }

  let repositoryLicense: RawGitHubLicense | null = null
  try {
    const repoRes = await client.rest.repos.get({ owner, repo })
    repositoryLicense = (repoRes.data.license as RawGitHubLicense | null | undefined) ?? null
  } catch {
    // Optional repository license metadata; omit cleanly if unavailable
  }

  const user = userRes.data as RawGitHubProfilePayload['user']
  const login = user.login?.trim() || owner
  const profileRepo = findPublicProfileRepository(
    allRepos as Array<(RawGitHubRepoNode & { default_branch?: string | null }) | null>,
    login,
  )
  const profileReadme = profileRepo
    ? await fetchProfileReadmeViaRest(client, login, profileRepo.name, profileRepo.defaultBranch)
    : null

  return {
    user,
    socialAccounts,
    pinnedItems: [],
    repositories: allRepos,
    repositoryLicense,
    profileReadme,
  }
}

export function createNeutralOfflineProfile(params: {
  title?: string
  owner?: string
  repo?: string
  licenseOverride?: LicenseRecord | null
}): NormalizedGitHubData {
  const displayName = params.title?.trim() || params.owner?.trim() || params.repo?.trim() || 'Blog'
  return {
    profile: {
      login: '',
      name: displayName,
      pronouns: null,
      avatarUrl: '',
      bio: null,
      url: '',
      company: null,
      location: null,
      websiteUrl: null,
      email: null,
      status: null,
      socialAccounts: [],
    },
    showcase: {
      mode: 'empty',
      items: [],
    },
    repositories: [],
    license: params.licenseOverride ?? null,
    profileReadme: null,
  }
}

export async function fetchGitHubProfileAndProjects(params: {
  owner: string
  repo: string
  title?: string
  token?: string
  octokit?: OctokitLike
  fixturePath?: string
  rawFixture?: RawGitHubProfilePayload
  licenseOverride?: LicenseRecord | null
  allowOfflineFallback?: boolean
}): Promise<NormalizedGitHubData> {
  if (params.rawFixture) {
    return normalizeGitHubProfilePayload(params.rawFixture, { licenseOverride: params.licenseOverride })
  }

  if (params.fixturePath) {
    const text = fs.readFileSync(params.fixturePath, 'utf-8')
    const raw = JSON.parse(text) as RawGitHubProfilePayload
    return normalizeGitHubProfilePayload(raw, { licenseOverride: params.licenseOverride })
  }

  if (!params.octokit && !params.token) {
    if (params.allowOfflineFallback) {
      return createNeutralOfflineProfile({
        title: params.title,
        owner: params.owner,
        repo: params.repo,
        licenseOverride: params.licenseOverride,
      })
    }
    throw new BuildDiagnosticsError([
      {
        field: 'GITHUB_TOKEN',
        code: 'GITHUB_PROFILE_FETCH_FAILED',
        message: 'GITHUB_TOKEN (or a profile fixture) is required to fetch public GitHub profile and repositories',
      },
    ])
  }

  const client: OctokitLike = params.octokit ?? (new Octokit({ auth: params.token }) as unknown as OctokitLike)

  try {
    type FirstPageResponse = {
      user: (RawGitHubProfilePayload['user'] & {
        pinnedItems?: { nodes?: Array<RawGitHubRepoNode | null> | null } | null
        repositories?: {
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
          nodes?: Array<RawGitHubRepoNode | null> | null
        } | null
      }) | null
      repository?: { licenseInfo?: RawGitHubLicense | null } | null
    }

    let firstData: FirstPageResponse
    try {
      firstData = await client.graphql<FirstPageResponse>(PROFILE_FIRST_PAGE_WITH_PINS_QUERY, {
        login: params.owner,
        owner: params.owner,
        repo: params.repo,
      })
    } catch (graphqlErr) {
      if (isPinnedItemsUnavailableError(graphqlErr)) {
        const restPayload = await fetchViaRestFallback(client, params.owner, params.repo)
        return normalizeGitHubProfilePayload(restPayload, { licenseOverride: params.licenseOverride })
      }
      throw graphqlErr
    }

    if (!firstData.user) {
      throw new Error(`GitHub repository owner "${params.owner}" was not found`)
    }

    const repositories: Array<RawGitHubRepoNode | null> = [...(firstData.user.repositories?.nodes ?? [])]
    let hasNextPage = Boolean(firstData.user.repositories?.pageInfo?.hasNextPage)
    let endCursor = firstData.user.repositories?.pageInfo?.endCursor ?? null

    while (hasNextPage && endCursor) {
      type NextPageResponse = {
        user?: {
          repositories?: {
            pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
            nodes?: Array<RawGitHubRepoNode | null> | null
          }
        } | null
      }
      const nextData = await client.graphql<NextPageResponse>(PROFILE_REPOS_NEXT_PAGE_QUERY, {
        login: params.owner,
        cursor: endCursor,
      })
      const pageNodes = nextData.user?.repositories?.nodes ?? []
      repositories.push(...pageNodes)
      hasNextPage = Boolean(nextData.user?.repositories?.pageInfo?.hasNextPage)
      endCursor = nextData.user?.repositories?.pageInfo?.endCursor ?? null
    }

    const profileRepo = findPublicProfileRepository(repositories, firstData.user.login)
    let profileReadme: RawGitHubProfileReadme | null = null
    if (profileRepo) {
      try {
        profileReadme = await fetchProfileReadmeViaGraphQL(client, firstData.user.login, profileRepo.name)
      } catch {
        profileReadme = await fetchProfileReadmeViaRest(client, firstData.user.login, profileRepo.name)
      }
    }

    const payload: RawGitHubProfilePayload = {
      user: firstData.user,
      pinnedItems: firstData.user.pinnedItems?.nodes ?? [],
      repositories,
      repositoryLicense: firstData.repository?.licenseInfo ?? null,
      profileReadme,
    }

    return normalizeGitHubProfilePayload(payload, { licenseOverride: params.licenseOverride })
  } catch (err) {
    if (err instanceof BuildDiagnosticsError) throw err
    throw new BuildDiagnosticsError([
      {
        field: 'github-profile',
        code: 'GITHUB_PROFILE_FETCH_FAILED',
        message: `Required GitHub profile/repository read failed (refusing to publish empty profile): ${
          err instanceof Error ? err.message : String(err)
        }`,
      },
    ])
  }
}

// Only explicitly public results may enter the static publication. Keep this
// enrichment separate from the author's directory, pins and repository count.
export async function lookupPublicRepositories(names:string[], options:{token?:string;octokit?:OctokitLike}) {
  const client=options.octokit??new Octokit({auth:options.token})
  const results=new Map<string,ProjectRecord>()
  for(let offset=0;offset<names.length;offset+=20){
    const batch=names.slice(offset,offset+20)
    const queries=batch.map((name,i)=>{
      const [owner,repo]=name.split('/')
      return 'r'+i+': repository(owner:'+JSON.stringify(owner)+',name:'+JSON.stringify(repo)+'){'+REPO_FIELDS_FRAGMENT+'}'
    })
    type Response=Record<string,(RawGitHubRepoNode & {visibility:string})|null>
    let data:Response
    try {
      data=await client.graphql<Response>('query SelectedRepositories { '+queries.join('\n')+' }')
    } catch(error) {
      // GitHub can return successful siblings alongside a missing repository.
      data=(error as {data?:Response})?.data??{}
    }
    batch.forEach((name,i)=>{
      const node=data['r'+i]
      if(node?.visibility!=='PUBLIC'||node.isPrivate!==false)return
      const repo=normalizeRepoNode(node)
      if(repo)results.set(name,repo)
    })
  }
  return results
}
