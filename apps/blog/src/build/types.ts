import type {SiteSettings} from './site-config'
import type {ProjectEntry} from './projects'
import type {Section, NavigationItem} from './sections'
import type {CommentInputPosition, CommentSortOrder} from '@slug/contract'

export interface BuildDiagnostic {
  file?: string
  field?: string
  code: string
  message: string
  severity?: 'error' | 'warning'
  line?: number
  column?: number
  endLine?: number
  endColumn?: number
}

export class BuildDiagnosticsError extends Error {
  readonly diagnostics: readonly BuildDiagnostic[]

  constructor(diagnostics: readonly BuildDiagnostic[]) {
    const summary = diagnostics
      .map(d => {
        const fileWithPos =
          d.file && d.line !== undefined
            ? d.column !== undefined
              ? `${d.file}:${d.line}:${d.column}`
              : `${d.file}:${d.line}`
            : d.file
        const loc = [fileWithPos, d.field].filter(Boolean).join(' › ')
        return loc ? `[${d.code}] ${loc}: ${d.message}` : `[${d.code}] ${d.message}`
      })
      .join('\n')
    super(`Build failed with ${diagnostics.length} error(s):\n${summary}`)
    this.name = 'BuildDiagnosticsError'
    this.diagnostics = diagnostics
  }
}

export type DateProvenance =
  | {source: 'front-matter'; field: 'published' | 'date' | 'modified' | 'updated'}
  | {source: 'git'; commitSha: string}

export type SocialAccountProvider =
  | 'BLUESKY'
  | 'FACEBOOK'
  | 'GENERIC'
  | 'HOMETOWN'
  | 'INSTAGRAM'
  | 'LINKEDIN'
  | 'MASTODON'
  | 'NPM'
  | 'REDDIT'
  | 'THREADS'
  | 'TWITCH'
  | 'TWITTER'
  | 'YOUTUBE'

export interface SocialAccountRecord {
  provider: SocialAccountProvider
  displayName: string
  url: string
}

export interface ProfileStatusRecord {
  emoji: string | null
  message: string | null
  busy: boolean
}

export interface ProfileRecord {
  login: string
  name: string | null
  pronouns: string | null
  avatarUrl: string
  bio: string | null
  url: string
  company: string | null
  location: string | null
  websiteUrl: string | null
  email: string | null
  status: ProfileStatusRecord | null
  socialAccounts: SocialAccountRecord[]
}

export interface LicenseRecord {
  name: string
  spdxId: string | null
  url: string | null
}

export interface ProjectParentRecord {
  nameWithOwner: string
  url: string
}

export interface ProjectRecord {
  id: string
  name: string
  url: string
  isPrivate: false
  isFork: boolean
  parent: ProjectParentRecord | null
  description: string | null
  primaryLanguage: {name: string; color: string | null} | null
  stargazerCount: number
  forkCount: number
  license: LicenseRecord | null
  topics: string[]
  updatedAt: string
}

export interface ShowcaseRecord {
  mode: 'pinned' | 'popular' | 'empty'
  items: ProjectRecord[]
}

export interface SiteRecord {
  owner: string
  repo: string
  title: string
  lang: string
  discussionCategory?: string
  sha: string
  baseUrl: string
  origin: string
  encodedBasePath: string
  decodedBasePath: string
  timezone: string
  community: boolean
  commentsOrigin?: string
  comments: boolean
  commentsInputPosition?: CommentInputPosition
  commentsDefaultOrder?: CommentSortOrder
  license: LicenseRecord | null
  profile: ProfileRecord
}

export interface ArticleSummary {
  section: string
  sourcePath: string
  filename: string
  stem: string
  encodedPath: string
  decodedPath: string
  canonicalUrl: string
  discussionTitle: string
  title: string
  description: string
  lang?: string
  publishedAt: string
  publishedLocalDate: string
  publishedProvenance: DateProvenance
  modifiedAt: string
  modifiedLocalDate: string
  modifiedProvenance: DateProvenance
  author: string | null
  tags: string[]
  readingTime: number
}

export interface TocEntry {
  id: string
  text: string
  depth: 2 | 3 | 4
}

export interface ArticleTranslation {
  lang: string
  label: string
  /** Encoded route without the site's base path, suitable for NextLink. */
  href: string
  canonicalUrl: string
}

export interface ArticleRecord extends ArticleSummary {
  /** Only present when a preview explicitly admits a draft. */
  draft?: boolean
  /** Includes the current version, in the same order on every translation. */
  translations?: ArticleTranslation[]
  /** The earliest dated version. Omitted on that version and on independent posts. */
  translationOf?: string
  /** Only present when another opted-in post hosts this version's discussion. */
  sharedDiscussion?: Pick<ArticleSummary, 'canonicalUrl' | 'discussionTitle' | 'title' | 'description'>
  searchKeywords?: string
  comments: boolean
  html: string
  assets: string[]
  toc?: TocEntry[]
  aliases?: string[]
}

export interface ProfileReadmeRecord {
  owner: string
  repo: string
  branch: string
  filename: string
  url: string
  html: string
}

export type PageRecord = {
  sectionIndex?: boolean
  generated?: boolean
  sitemapModifiedAt?: string
  /** Decoded, site-relative folder containing this tree source. */
  tree?: {directory: string; order?: number}
  projects?: ProjectEntry[]
  project?: ProjectEntry
  headingOnly?: boolean
} & Omit<
  ArticleRecord,
  | 'publishedAt'
  | 'modifiedAt'
  | 'publishedLocalDate'
  | 'modifiedLocalDate'
  | 'publishedProvenance'
  | 'modifiedProvenance'
>

export interface PublicationModel {
  searchCacheTag?: string
  pages: PageRecord[]
  sections: Section[]
  nav: NavigationItem[]
  site: SiteRecord
  showcase: ShowcaseRecord
  repositories: ProjectRecord[]
  articles: ArticleRecord[]
  profileReadme: ProfileReadmeRecord | null
  commitInstant: string
}

export interface BuildConfig {
  siteSettings?: SiteSettings
  /** Accepted for compatibility with older build scripts. */
  repoId?: number
  contentDir: string
  outputDir: string
  baseUrl?: string
  owner: string
  repo: string
  title?: string
  lang?: string
  discussionCategory?: string
  sha: string
  timezone?: string
  community?: boolean
  commentsOrigin?: string
  comments?: boolean
  commentsInputPosition?: CommentInputPosition
  commentsDefaultOrder?: CommentSortOrder
  license?: string
  licenseName?: string
  licenseUrl?: string
  drafts?: boolean
  githubToken?: string
  profileFixturePath?: string
  allowLocalBaseUrl?: boolean
  /** Fall back to a neutral, offline profile when neither a GitHub token nor fixture is provided. */
  allowOfflineProfile?: boolean
}
