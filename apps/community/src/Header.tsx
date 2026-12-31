import {createSignal, omit} from 'solid-js'
import {Button, TextInput} from './controls/Fields'
import {BookmarkIcon, HashIcon, PeopleIcon, SearchIcon, SignOutIcon, TelescopeIcon} from './controls/Icons'
import styles from './Community.module.css'
import slug from './slug.svg?url'
import {request, type LoginTarget, type Session} from './api'
import type {Filters} from './model'
import {Author, SignIn, useHydrated} from './shared'
import {topicUrl} from './urls'

interface Props extends LoginTarget {
  session?: Session
  filters?: Filters
}

export function Header(props: Props) {
  const ready = useHydrated()
  const target = omit(props, 'filters', 'session', 'following', 'topics', 'bookmarks')
  const following = () => props.following ?? props.filters?.scope === 'following'
  const scoped = () => following() && !!props.session?.viewer
  const topic = () => (!following() ? (props.filters?.topic ?? undefined) : undefined)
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
          <a href="/" aria-current={props.filters && !following() && !topic() ? 'page' : undefined}>
            <TelescopeIcon /> Explore
          </a>
          <a href="/following" aria-current={following() ? 'page' : undefined}>
            <PeopleIcon /> Following
          </a>
          <a href="/topics" aria-current={!following() && (props.topics || topic()) ? 'page' : undefined}>
            <HashIcon /> Topics
          </a>
          <a href="/bookmarks" aria-current={props.bookmarks ? 'page' : undefined}>
            <BookmarkIcon /> Bookmarks
          </a>
        </nav>
        {!props.topics && !props.bookmarks && (
          <search class={styles.search}>
            <form
              method="get"
              action={scoped() ? '/following' : props.filters?.topic ? topicUrl(props.filters.topic) : '/'}
              aria-label={scoped() ? 'Search following' : 'Search community'}
            >
              {scoped() && props.filters?.topic && <input type="hidden" name="topic" value={props.filters.topic} />}
              {props.filters?.kind && <input type="hidden" name="kind" value={props.filters.kind} />}
              <TextInput
                block
                name="q"
                type="search"
                maxlength={100}
                defaultValue={props.filters?.q ?? ''}
                leadingVisual={SearchIcon}
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                aria-label={scoped() ? 'Search posts in Following' : 'Search posts'}
                placeholder={scoped() ? 'Search feed' : 'Search posts'}
              />
            </form>
          </search>
        )}
        {props.session &&
          (props.session.viewer ? (
            <div class={styles.account}>
              <Author author={props.session.viewer} />
              <Button size="small" leadingVisual={SignOutIcon} onClick={logout} disabled={!ready()}>
                Sign out
              </Button>
            </div>
          ) : (
            <SignIn
              demo={props.session.demo}
              following={following()}
              bookmarks={props.bookmarks}
              topics={props.topics}
              topic={topic()}
              {...target}
            />
          ))}
      </div>
      {props.session?.viewer && (
        <noscript>
          Enable JavaScript to save posts, follow authors and topics, post, react, moderate or sign out.
        </noscript>
      )}
      {error() && <p role="alert">{error()}</p>}
    </header>
  )
}
