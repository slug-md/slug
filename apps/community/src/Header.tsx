import {createSignal} from 'solid-js'
import {Button, TextInput} from './controls/Fields'
import {BookmarkIcon, HashIcon, PeopleIcon, SearchIcon, SignOutIcon, TelescopeIcon} from './controls/Icons'
import styles from './Community.module.css'
import slug from './slug.svg?url'
import {request, type LoginTarget, type Session} from './api'
import type {Filters} from './Feed'
import {Author, SignIn, useHydrated} from './shared'
import {topicUrl} from './urls'

interface Props extends LoginTarget {
  session?: Session
  filters?: Filters
}

export function Header({
  session,
  filters,
  following = filters?.scope === 'following',
  topics,
  bookmarks,
  ...target
}: Props) {
  const ready = useHydrated()
  const scoped = following && !!session?.viewer
  const topic = !following ? (filters?.topic ?? undefined) : undefined
  const [error, setError] = createSignal('')
  async function logout() {
    try {
      await request('/auth/logout', {})
      location.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <header class={styles.header}>
      <div class={styles.inner}>
        <a class={styles.brand} href="/">
          <img src={slug} width={42} height={34} alt="" />
          <strong>Slug</strong>
          <span>Community</span>
        </a>
        <nav aria-label="Feeds" class={styles.feeds}>
          <a href="/" aria-current={filters && !following && !topic ? 'page' : undefined}>
            <TelescopeIcon /> Explore
          </a>
          <a href="/following" aria-current={following ? 'page' : undefined}>
            <PeopleIcon /> Following
          </a>
          <a href="/topics" aria-current={!following && (topics || topic) ? 'page' : undefined}>
            <HashIcon /> Topics
          </a>
          <a href="/bookmarks" aria-current={bookmarks ? 'page' : undefined}>
            <BookmarkIcon /> Bookmarks
          </a>
        </nav>
        {!topics && !bookmarks && (
          <search class={styles.search}>
            <form
              method="get"
              action={scoped ? '/following' : filters?.topic ? topicUrl(filters.topic) : '/'}
              aria-label={scoped ? 'Search following' : 'Search community'}
            >
              {scoped && filters?.topic && <input type="hidden" name="topic" value={filters.topic} />}
              {filters?.kind && <input type="hidden" name="kind" value={filters.kind} />}
              <TextInput
                block
                name="q"
                type="search"
                maxlength={100}
                defaultValue={filters?.q ?? ''}
                leadingVisual={SearchIcon}
                autocorrect="off"
                autocapitalize="none"
                spellcheck={false}
                aria-label={scoped ? 'Search posts in Following' : 'Search posts'}
                placeholder={scoped ? 'Search feed' : 'Search posts'}
              />
            </form>
          </search>
        )}
        {session &&
          (session.viewer ? (
            <div class={styles.account}>
              <Author author={session.viewer} />
              <Button size="small" leadingVisual={SignOutIcon} onClick={logout} disabled={!ready()}>
                Sign out
              </Button>
            </div>
          ) : (
            <SignIn
              demo={session.demo}
              following={following}
              bookmarks={bookmarks}
              topics={topics}
              topic={topic}
              {...target}
            />
          ))}
      </div>
      {session?.viewer && (
        <noscript>
          Enable JavaScript to save posts, follow authors and topics, post, react, moderate or sign out.
        </noscript>
      )}
      {error() && <p role="alert">{error()}</p>}
    </header>
  )
}
