'use client'

import {RepoForkedIcon, RepoIcon, StarIcon} from '@primer/octicons-react'
import {Label, Link} from '@primer/react'
import type {ShowcaseRecord} from '../build/types'
import {useLanguage} from './LanguageProvider'
import styles from './RepoShowcase.module.css'

interface RepoShowcaseProps {
  showcase: ShowcaseRecord
}

export function RepoShowcase({showcase}: RepoShowcaseProps) {
  const {messages, siteLang} = useLanguage()
  if (showcase.mode === 'empty' || showcase.items.length === 0) {
    return null
  }

  const heading = showcase.mode === 'pinned' ? messages.showcase.pinned : messages.showcase.popular

  return (
    <section aria-labelledby="showcase-heading" className={styles.root} data-showcase-mode={showcase.mode}>
      <h2 className={styles.heading} id="showcase-heading">
        {heading}
      </h2>

      <ol className={styles.grid}>
        {showcase.items.map(repo => (
          <li className={styles.card} key={repo.id}>
            <div className={styles.cardHeader}>
              <span aria-hidden="true" className={styles.repoIcon}>
                <RepoIcon size={16} />
              </span>
              <Link className={styles.repoName} href={repo.url} rel="noopener noreferrer" target="_blank">
                {repo.name}
              </Link>
              <Label className={styles.visibilityLabel} variant="secondary">
                {messages.showcase.publicLabel}
              </Label>
            </div>

            {repo.parent && (
              <p className={styles.forkLine}>
                {messages.showcase.forkedFrom}{' '}
                <Link href={repo.parent.url} rel="noopener noreferrer" target="_blank">
                  {repo.parent.nameWithOwner}
                </Link>
              </p>
            )}

            {repo.description && (
              <p className={styles.description} lang={siteLang}>
                {repo.description}
              </p>
            )}

            <div className={styles.meta}>
              {repo.primaryLanguage && (
                <span className={styles.metaItem}>
                  <span
                    aria-hidden="true"
                    className={styles.langDot}
                    style={{backgroundColor: repo.primaryLanguage.color ?? 'var(--fgColor-muted)'}}
                  />
                  <span>{repo.primaryLanguage.name}</span>
                </span>
              )}

              {repo.stargazerCount > 0 && (
                <Link
                  aria-label={messages.controls.stars(repo.stargazerCount, repo.name)}
                  className={styles.metaLink}
                  href={`${repo.url}/stargazers`}
                  muted
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <StarIcon size={16} />
                  <span>{repo.stargazerCount}</span>
                </Link>
              )}

              {repo.forkCount > 0 && (
                <Link
                  aria-label={messages.controls.forks(repo.forkCount, repo.name)}
                  className={styles.metaLink}
                  href={`${repo.url}/forks`}
                  muted
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <RepoForkedIcon size={16} />
                  <span>{repo.forkCount}</span>
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
