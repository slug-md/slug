import {createMemo, For, Show} from 'solid-js'
import {PAGE_SIZE} from '../src/lib/pagination'
import type {Pagination as PageInfo} from './data'
import {Icon} from './Icon'
import {useLanguage} from './Language'
import {paginationLabels} from './pagination-labels'
import styles from './Pagination.module.css'

interface Props {
  page: PageInfo
  heading: string
  filtered?: {current: number; total: number; select: (page: number) => void}
}

export function Pagination(props: Props) {
  const ui = useLanguage()
  const labels = () => paginationLabels(ui.locale)
  const current = () => (props.filtered ?? props.page).current
  const last = () => Math.ceil((props.filtered ?? props.page).total / PAGE_SIZE)
  const numbers = createMemo(() => {
    const n = current()
    const end = last()
    // Primer keeps two neighbors on either side, extending the range near either end.
    if (end <= 9) return Array.from({length: end}, (_, i) => i + 1)
    if (n <= 5) return [1, 2, 3, 4, 5, 6, 7, null, end]
    if (n >= end - 4) return [1, null, end - 6, end - 5, end - 4, end - 3, end - 2, end - 1, end]
    return [1, null, n - 2, n - 1, n, n + 1, n + 2, null, end]
  })
  function control(n: number | null, rel?: 'prev' | 'next') {
    if (n === null)
      return (
        <span class={styles.gap} aria-hidden="true">
          …
        </span>
      )
    if (n === current())
      return (
        <span class={styles.link} aria-current="page">
          {n}
        </span>
      )
    const label = rel ? undefined : labels().page(n)
    const body = rel ? (
      <>
        {rel === 'prev' && <Icon name="chevron-left" />}
        {labels()[rel]}
        {rel === 'next' && <Icon name="chevron-right" />}
      </>
    ) : (
      n
    )
    if (n < 1 || n > last())
      return (
        <button type="button" class={styles.link} disabled>
          {body}
        </button>
      )
    const filtered = props.filtered
    if (filtered)
      return (
        <button
          type="button"
          class={styles.link}
          aria-label={label}
          data-next={rel === 'next' ? '' : undefined}
          data-prev={rel === 'prev' ? '' : undefined}
          onClick={() => {
            filtered.select(n)
            const heading = document.getElementById(props.heading)
            heading?.focus({preventScroll: true})
            heading?.scrollIntoView()
          }}
        >
          {body}
        </button>
      )
    const path = n === 1 ? props.page.first : props.page.directory + '/' + n
    return (
      <a class={styles.link} href={path + '#' + props.heading} rel={rel} aria-label={label}>
        {body}
      </a>
    )
  }
  return (
    <Show when={last() > 1}>
      <nav aria-label={labels().label} data-pagination="" class={styles.pages}>
        {control(current() - 1, 'prev')}
        <div class={styles.numbers}>
          <For each={numbers()} keyed={false}>
            {n => <>{control(n())}</>}
          </For>
        </div>
        {control(current() + 1, 'next')}
      </nav>
    </Show>
  )
}
