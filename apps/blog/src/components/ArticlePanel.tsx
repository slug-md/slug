import type {ArticleTranslation} from '../build/types'
import {ArticleLanguages} from './ArticleLanguages'
import {MermaidPanZoom} from './MermaidPanZoom'
import styles from './ArticlePanel.module.css'

interface ArticlePanelProps {
  html: string
  lang: string
  translations?: ArticleTranslation[]
  dataAttributes?: Record<string, string>
}

export function ArticlePanel({html, lang, translations, dataAttributes}: ArticlePanelProps) {
  const hasMermaid = html.includes('data-mermaid-diagram="true"')

  return (
    <article className={styles.root} lang={lang} {...dataAttributes}>
      {translations && <ArticleLanguages current={lang} versions={translations} />}
      <div className={`markdown-body ${styles.body}`} dangerouslySetInnerHTML={{__html: html}} />
      {hasMermaid && <MermaidPanZoom />}
    </article>
  )
}
