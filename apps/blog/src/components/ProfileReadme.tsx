import {Link} from '@primer/react'
import type {ProfileReadmeRecord} from '../build/types'
import {MermaidPanZoom} from './MermaidPanZoom'
import styles from './ProfileReadme.module.css'

interface ProfileReadmeProps {
  lang: string
  readme: ProfileReadmeRecord | null
}

export function ProfileReadme({readme, lang}: ProfileReadmeProps) {
  if (!readme) {
    return null
  }

  const hasMermaid = readme.html.includes('data-mermaid-diagram="true"')

  return (
    <article
      className={styles.root}
      lang={lang}
      data-profile-readme="true"
      data-profile-readme-repo={`${readme.owner}/${readme.repo}`}
    >
      <header className={styles.header}>
        <Link className={styles.breadcrumb} href={readme.url} rel="noopener noreferrer" target="_blank">
          <span>{readme.owner}</span>
          <span className={styles.separator}>/</span>
          <span className={styles.filename}>{readme.filename}</span>
        </Link>
      </header>
      <div className="markdown-body" dangerouslySetInnerHTML={{__html: readme.html}} />
      {hasMermaid && <MermaidPanZoom />}
    </article>
  )
}
