import {For, Show} from 'solid-js'
import type {JSX} from '@solidjs/web'
import type {TocEntry} from '../src/build/types'
import styles from '../src/components/PostToc.module.css'
import links from './ArticleToc.module.css'
import {useLanguage} from './Language'

interface TocProps {
  entries: TocEntry[]
  contentLang: string
}

function Contents(props: TocProps) {
  const ui = useLanguage()
  return (
    <nav aria-label={ui.messages.toc.ariaLabel} class={styles.navList}>
      <ul class={links.list}>
        <For each={props.entries}>
          {entry => (
            <li class={styles.navItem} data-depth={entry.depth}>
              <a class={links.item} lang={props.contentLang} href={`#${entry.id}`}>
                {entry.text}
              </a>
            </li>
          )}
        </For>
      </ul>
    </nav>
  )
}

export function PostToc(props: TocProps & {footer?: JSX.Element}) {
  const ui = useLanguage()
  return (
    <Show when={props.entries.length}>
      <aside aria-label={ui.messages.toc.ariaLabel} class={styles.root} data-post-toc="true">
        <div class={styles.tocSection}>
          <h2 class={styles.heading}>{ui.messages.toc.heading}</h2>
          <Contents entries={props.entries} contentLang={props.contentLang} />
        </div>
        {props.footer}
      </aside>
    </Show>
  )
}

export function MobilePostToc(props: TocProps) {
  const ui = useLanguage()
  return (
    <Show when={props.entries.length}>
      <details class={styles.mobileDisclosure} data-mobile-toc="true">
        <summary class={styles.mobileSummary}>{ui.messages.toc.heading}</summary>
        <Contents entries={props.entries} contentLang={props.contentLang} />
      </details>
    </Show>
  )
}
