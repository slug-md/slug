import {MermaidPanZoom} from './MermaidPanZoom'
import styles from './ArticlePanel.module.css'

interface ArticlePanelProps {
  html: string
  lang?: string
  dataAttributes?: Record<string, string>
}

export function ArticlePanel({html, lang, dataAttributes}: ArticlePanelProps) {
  const hasMermaid = html.includes('data-mermaid-diagram="true"')

  return (
    <article className={styles.root} lang={lang} {...dataAttributes}>
      <div className="markdown-body" dangerouslySetInnerHTML={{__html: html}} />
      {hasMermaid && <MermaidPanZoom />}
    </article>
  )
}
