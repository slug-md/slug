import {createUniqueId} from 'solid-js'
import {useCommentMessages} from './i18n'
import styles from './LoadMore.module.css'

export function LoadMore(props: {hiddenCount: number; loading?: boolean; onLoadMore: () => void}) {
  const messages = useCommentMessages()
  const patternId = createUniqueId()
  return (
    <div class={styles.container}>
      <svg class={styles.zigzag} aria-hidden="true" width="100%" height="16">
        <defs>
          <pattern id={patternId} width="16" height="16" patternUnits="userSpaceOnUse">
            <path
              d="M0 11L8 5L16 11"
              fill="none"
              stroke="var(--borderColor-default)"
              stroke-linecap="square"
              stroke-width="1.5"
            />
          </pattern>
        </defs>
        <rect width="100%" height="16" fill={`url(#${patternId})`} />
      </svg>
      <button type="button" class={styles.button} disabled={props.loading} onClick={() => props.onLoadMore()}>
        <span class={styles.hiddenCount}>{messages().hidden(props.hiddenCount)}</span>
        <span class={styles.actionText}>{props.loading ? messages().loading : messages().loadMore}</span>
      </button>
    </div>
  )
}
