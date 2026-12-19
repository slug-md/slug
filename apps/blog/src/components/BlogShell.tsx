import {encodePathSegment} from '@slug/contract'
import {SmileyIcon} from '@primer/octicons-react'
import {Avatar} from '@primer/react'
import Link from 'next/link'
import type {ReactNode} from 'react'
import type {ProfileStatusRecord, PublicationModel} from '../build/types'
import {exportSection, exportSlug} from '../lib/export-slug'
import {getMessages} from '../lib/i18n'
import {NavigationBar} from './NavigationBar'
import {OctofaceIcon} from './OctofaceIcon'
import styles from './BlogShell.module.css'

function StatusEmojiVisual({emoji}: {emoji: string | null}) {
  if (emoji === ':octocat:') {
    return <OctofaceIcon size={16} />
  }
  if (emoji) {
    return <span>{emoji}</span>
  }
  return <SmileyIcon size={16} />
}

function resolveStatusDisplayMessage(
  status: ProfileStatusRecord,
  busyLabel: string,
): {
  text: string | null
  srBusySuffix: boolean
} {
  const text = status.message ?? (status.busy ? busyLabel : null)
  const srBusySuffix = Boolean(status.busy && status.message && !/\bbusy\b/i.test(status.message))
  return {text, srBusySuffix}
}

function firstInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'B'
  return Array.from(trimmed)[0]!.toUpperCase()
}

interface BlogShellProps {
  publication: PublicationModel
  children: ReactNode
}

function buildExportAliases(publication: PublicationModel): Record<string, string> | undefined {
  const aliases: Record<string, string> = {}
  const navPaths = new Set(publication.nav.map(item => item.path))
  for (const section of publication.sections) {
    const exported = exportSection(section.name)
    const canonical = '/' + encodePathSegment(section.name)
    if (exported !== section.name) {
      aliases['/' + exported] = canonical
    }
  }
  for (const doc of [...publication.articles, ...publication.pages.filter(p => !p.sectionIndex)]) {
    const canonical = doc.encodedPath.slice(publication.site.encodedBasePath.length)
    if (!navPaths.has(canonical)) continue
    const exportedLeaf = exportSlug(doc)
    const exportedFolder = doc.section ? exportSection(doc.section) : ''
    const exportedPath = '/' + [exportedFolder, exportedLeaf].filter(Boolean).join('/')
    if (exportedPath !== canonical) {
      aliases[exportedPath] = canonical
    }
  }
  return Object.keys(aliases).length > 0 ? aliases : undefined
}

export function BlogShell({publication, children}: BlogShellProps) {
  const {site} = publication
  const messages = getMessages(site.lang)
  const authorName = site.profile.name || site.profile.login || site.title || 'Blog'
  const status = site.profile.status
  const statusDisplay = status ? resolveStatusDisplayMessage(status, messages.profile.busy) : null
  const exportAliases = buildExportAliases(publication)

  return (
    <div className={styles.root} data-shell-grid="true">
      <div className={styles.avatar} data-identity-rail="true">
        <Link className={styles.avatarLink} data-profile-avatar-sentinel="true" href="/">
          {site.profile.avatarUrl ? (
            <Avatar
              alt={messages.profile.avatarAlt(authorName)}
              className={styles.avatarImage}
              size={296}
              src={site.profile.avatarUrl}
            />
          ) : (
            <span
              aria-label={messages.profile.avatarAlt(authorName)}
              className={styles.avatarFallback}
              data-avatar-fallback="true"
              role="img"
            >
              {firstInitial(authorName)}
            </span>
          )}
        </Link>
        {status && statusDisplay && (
          <div
            className={styles.avatarStatus}
            data-profile-status="avatar"
            data-status-busy={status.busy ? 'true' : 'false'}
            data-status-expandable={statusDisplay.text ? 'true' : 'false'}
          >
            <span aria-hidden={Boolean(statusDisplay.text && !status.emoji)} className={styles.avatarStatusIcon}>
              <StatusEmojiVisual emoji={status.emoji} />
            </span>
            {statusDisplay.text && (
              <span className={styles.avatarStatusMessage}>
                {statusDisplay.text}
                {statusDisplay.srBusySuffix && <span className="sr-only"> ({messages.profile.busy})</span>}
              </span>
            )}
          </div>
        )}
      </div>

      <header className={styles.identity}>
        <div className={styles.nameRow}>
          <Link className={styles.identityLink} href="/">
            <span className={styles.displayName}>{authorName}</span>
          </Link>
          {site.profile.pronouns && (
            <span className={styles.pronouns} data-profile-pronouns="true">
              <span aria-hidden="true">·</span>
              <span>{site.profile.pronouns}</span>
            </span>
          )}
        </div>
        {site.profile.bio && <p className={styles.bio}>{site.profile.bio}</p>}
        {status && statusDisplay && (
          <div
            className={styles.mobileStatus}
            data-profile-status="mobile"
            data-status-busy={status.busy ? 'true' : 'false'}
          >
            <span aria-hidden={Boolean(statusDisplay.text && !status.emoji)} className={styles.mobileStatusIcon}>
              <StatusEmojiVisual emoji={status.emoji} />
            </span>
            {statusDisplay.text && (
              <span className={styles.mobileStatusMessage}>
                {statusDisplay.text}
                {statusDisplay.srBusySuffix && <span className="sr-only"> ({messages.profile.busy})</span>}
              </span>
            )}
          </div>
        )}
      </header>

      <div aria-hidden="true" className={styles.navSentinel} data-nav-sentinel="true" />

      <div className={styles.nav}>
        <NavigationBar
          authorName={authorName}
          avatarUrl={site.profile.avatarUrl}
          encodedBasePath={site.encodedBasePath}
          exportAliases={exportAliases}
          items={publication.nav}
        />
      </div>

      {children}
    </div>
  )
}

interface BlogShellBodyProps {
  rail: ReactNode
  children: ReactNode
}

export function BlogShellBody({rail, children}: BlogShellBodyProps) {
  return (
    <>
      <div className={styles.rail}>{rail}</div>

      <main className={styles.main} id="main-content">
        {children}
      </main>
    </>
  )
}
