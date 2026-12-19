import {LawIcon, RepoForkedIcon, StarIcon} from '@primer/octicons-react'
import {Link} from '@primer/react'
import type {ProjectRecord} from '../build/types'
import styles from './RepositoryMeta.module.css'

export function RepositoryMeta({repo}: {repo: ProjectRecord}) {
  return (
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
          aria-label={`${repo.stargazerCount} stars on ${repo.name}`}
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
          aria-label={`${repo.forkCount} forks of ${repo.name}`}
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

      {repo.license && (
        <span className={styles.metaItem}>
          <LawIcon size={16} />
          <span>{repo.license.name}</span>
        </span>
      )}
    </div>
  )
}
