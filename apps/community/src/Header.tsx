import {useState} from 'react'
import {Button, TextInput} from '@primer/react'
import {SearchIcon, SignOutIcon} from '@primer/octicons-react'
import styles from './Community.module.css'
import slug from './slug.svg?url'
import {request, type Session} from './api'
import type {Filters} from './Feed'
import {Author, SignIn, useHydrated} from './shared'
import {topicUrl} from './urls'

interface Props {
  session?: Session
  filters?: Filters
  post?: string
  create?: boolean
  reader?: string
}

export function Header({session, filters, post, create, reader}: Props) {
  const ready = useHydrated()
  const [error, setError] = useState('')
  async function logout() {
    try {
      await request('/auth/logout', {})
      location.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <a className={styles.brand} href="/">
          <img src={slug} width={42} height={34} alt="" />
          <strong>Slug</strong>
          <span>Community</span>
        </a>
        <search className={styles.search}>
          <form method="get" action={filters?.topic ? topicUrl(filters.topic) : '/'} aria-label="Search community">
            {filters?.kind && <input type="hidden" name="kind" value={filters.kind} />}
            <TextInput
              block
              name="q"
              type="search"
              maxLength={100}
              defaultValue={filters?.q ?? ''}
              leadingVisual={SearchIcon}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="Search posts"
              placeholder="Search posts"
            />
          </form>
        </search>
        {session &&
          (session.viewer ? (
            <div className={styles.account}>
              <Author author={session.viewer} />
              <Button size="small" leadingVisual={SignOutIcon} onClick={logout} disabled={!ready}>
                Sign out
              </Button>
            </div>
          ) : (
            <SignIn demo={session.demo} post={post} create={create} reader={reader} />
          ))}
      </div>
      {session?.viewer && <noscript>Enable JavaScript to post, react, moderate or sign out.</noscript>}
      {error && <p role="alert">{error}</p>}
    </header>
  )
}
