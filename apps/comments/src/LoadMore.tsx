import {useId} from 'react'
import styles from './LoadMore.module.css'

export function LoadMore({
  hiddenCount,
  loading = false,
  onLoadMore,
}: {
  hiddenCount: number
  loading?: boolean
  onLoadMore: () => void
}) {
  const patternId = useId()
  return (
    <div className={styles.container}>
      <svg className={styles.zigzag} aria-hidden="true" width="100%" height="16">
        <defs>
          <pattern id={patternId} width="16" height="16" patternUnits="userSpaceOnUse">
            <path
              d="M0 11L8 5L16 11"
              fill="none"
              stroke="var(--borderColor-default)"
              strokeLinecap="square"
              strokeWidth="1.5"
            />
          </pattern>
        </defs>
        <rect width="100%" height="16" fill={`url(#${patternId})`} />
      </svg>
      <button type="button" className={styles.button} disabled={loading} onClick={onLoadMore}>
        <span className={styles.hiddenCount}>
          {hiddenCount === 1 ? '1 hidden item' : `${hiddenCount} hidden items`}
        </span>
        <span className={styles.actionText}>{loading ? 'Loading...' : 'Load more...'}</span>
      </button>
    </div>
  )
}
