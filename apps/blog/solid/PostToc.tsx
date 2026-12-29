import type {JSX} from '@solidjs/web'
import type {TocEntry} from '../src/build/types'
import styles from '../src/components/PostToc.module.css'
import links from './ArticleToc.module.css'
import {useLanguage} from './Language'

interface TocProps {
  entries: TocEntry[]
  contentLang: string
}

function Contents({entries, contentLang}: TocProps) {
  const ui = useLanguage()
  return (
    <nav aria-label={ui.messages.toc.ariaLabel} class={styles.navList}>
      <ul class={links.list}>
        {entries.map(entry => (
          <li class={styles.navItem} data-depth={entry.depth}>
            <a class={links.item} lang={contentLang} href={`#${entry.id}`}>
              {entry.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function PostToc(props: TocProps & {footer?: JSX.Element}) {
  const ui = useLanguage()
  if (!props.entries.length) return null
  return (
    <aside aria-label={ui.messages.toc.ariaLabel} class={styles.root} data-post-toc="true">
      <div class={styles.tocSection}>
        <h2 class={styles.heading}>{ui.messages.toc.heading}</h2>
        <Contents entries={props.entries} contentLang={props.contentLang} />
      </div>
      {props.footer}
    </aside>
  )
}

export function MobilePostToc(props: TocProps) {
  const ui = useLanguage()
  if (!props.entries.length) return null
  return (
    <details class={styles.mobileDisclosure} data-mobile-toc="true">
      <summary class={styles.mobileSummary}>{ui.messages.toc.heading}</summary>
      <Contents entries={props.entries} contentLang={props.contentLang} />
    </details>
  )
}
