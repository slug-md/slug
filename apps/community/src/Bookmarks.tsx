import {createSignal, For, onSettled, Show} from 'solid-js'
import {ArrowUpRightIcon, BookmarkIcon, ListUnorderedIcon, LockIcon, PlusIcon, SearchIcon} from './controls/Icons'
import {Button, LinkButton, TextInput} from './controls/Fields'
import {request, type Session} from './api'
import {BookmarkButton, ListForm} from './BookmarkButton'
import {Header} from './Header'
import {Metadata} from './Metadata'
import type {ListOverview, SavedEntry, SavedFeed} from './model'
import {Author, PostTabs, RenderTime, SignIn, Timestamp, Topic, useHydrated, usePageActive} from './shared'
import {articleUrl, bookmarksUrl, postUrl} from './urls'
import community from './Community.module.css'
import styles from './Bookmarks.module.css'

type Library = SavedFeed & ListOverview
type Filters = {list: string | null; kind: string | null; q: string | null}
interface SignedIn {
  session: Session
  library: Library
  filters: Filters
  archive: boolean
  now: number
}

export type BookmarksProps = SignedIn | {session: Session; signIn: true}

export function BookmarksPage(props: BookmarksProps) {
  return (
    <>
      <Metadata title="Bookmarks" noindex />
      <Header session={props.session} bookmarks />
      {'signIn' in props ? (
        <main class={community.page}>
          <div class={community.empty}>
            <BookmarkIcon size={32} />
            <h1>Bookmarks</h1>
            <p>Sign in to save articles and discussions and organize them in private reading lists.</p>
            <SignIn demo={props.session.demo} bookmarks />
          </div>
        </main>
      ) : (
        <RenderTime value={props.now}>
          <Collection {...props} />
        </RenderTime>
      )}
    </>
  )
}

function Lists(props: ListOverview & {active: string | null}) {
  const pageActive = usePageActive()
  const ready = useHydrated()
  const [editing, setEditing] = createSignal<'create' | 'rename' | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const selected = () => props.lists.find(list => list.id === props.active)
  let createButton!: HTMLButtonElement
  let renameButton!: HTMLButtonElement

  async function manage(action: 'create' | 'rename' | 'delete', name?: string) {
    if (busy()) return
    if (action === 'delete' && !window.confirm('Delete “' + selected()?.name + '”? Your bookmarks will be kept.'))
      return
    setBusy(true)
    setError('')
    try {
      const result = await request<{listId?: string}>('/api/bookmarks', {
        action,
        name,
        listId: action === 'create' ? undefined : props.active,
      })
      if (!pageActive()) return
      if (action === 'rename') location.reload()
      else location.assign(bookmarksUrl({list: result.listId ?? null}))
      return true
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <aside class={styles.sidebar}>
      <h2>Reading lists</h2>
      <nav class={styles.lists} aria-label="Reading lists">
        <a href="/bookmarks" aria-current={!props.active ? 'page' : undefined}>
          <BookmarkIcon /> All bookmarks <span aria-hidden="true">{props.total}</span>
        </a>
        <For each={props.lists}>
          {list => (
            <a href={bookmarksUrl({list: list.id})} aria-current={props.active === list.id ? 'page' : undefined}>
              <ListUnorderedIcon /> {list.name} <span aria-hidden="true">{list.count}</span>
            </a>
          )}
        </For>
      </nav>
      <Show
        keyed
        when={editing()}
        fallback={
          <>
            <Button
              ref={element => (createButton = element)}
              block
              leadingVisual={PlusIcon}
              disabled={!ready() || busy()}
              onClick={() => setEditing('create')}
            >
              New list
            </Button>
            {selected() && (
              <div class={styles.controls}>
                <Button
                  ref={element => (renameButton = element)}
                  variant="invisible"
                  size="small"
                  disabled={!ready() || busy()}
                  onClick={() => setEditing('rename')}
                >
                  Rename list
                </Button>
                <Button variant="invisible" size="small" disabled={!ready() || busy()} onClick={() => manage('delete')}>
                  Delete list
                </Button>
              </div>
            )}
          </>
        }
      >
        {action => (
          <ListForm
            initial={action === 'rename' ? selected()?.name : undefined}
            busy={busy()}
            onSubmit={name => manage(action, name)}
            onCancel={() => {
              setEditing(null)
              setError('')
              onSettled(() => (action === 'rename' ? renameButton : createButton).focus())
            }}
          />
        )}
      </Show>
      {error() && <p role="alert">{error()}</p>}
    </aside>
  )
}

function SavedRow(props: {item: SavedEntry; refresh: () => void}) {
  const external = () => props.item.kind === 'article' && !props.item.readable
  function href() {
    const {kind, id, title, readable, canonicalUrl} = props.item
    return kind === 'discussion' ? postUrl(id, title) : readable ? articleUrl(id, title) : canonicalUrl!
  }
  return (
    <article class={community.entry}>
      <div class={community.row}>
        <Author author={props.item.author} />
        <span class={community.stat}>
          Saved <Timestamp time={props.item.savedAt} />
        </span>
      </div>
      <h2 class={community.title}>
        <a href={href()} rel={external() ? 'ugc noreferrer' : undefined}>
          {props.item.title}
          {external() && (
            <>
              {' '}
              <ArrowUpRightIcon />
            </>
          )}
        </a>
      </h2>
      {props.item.excerpt && <p class={community.excerpt}>{props.item.excerpt}</p>}
      <div class={community.actions}>
        <span class={community.stat}>{props.item.kind === 'article' ? 'Article' : 'Discussion'}</span>
        <For each={props.item.topics}>{name => <Topic name={name} />}</For>
        <BookmarkButton entry={props.item} onChange={props.refresh} />
      </div>
    </article>
  )
}

function Collection(props: SignedIn) {
  const pageActive = usePageActive()
  const [data, setData] = createSignal(() => props.library)
  const [error, setError] = createSignal('')
  let version = 0
  const selected = () => data().lists.find(item => item.id === props.filters.list)

  async function refresh() {
    if (!pageActive()) return
    const current = ++version
    setError('')
    try {
      const next = await request<Library>('/api/bookmarks' + location.search)
      if (current === version) setData(next)
    } catch (e) {
      if (current === version) setError((e as Error).message)
    }
  }

  return (
    <main class={community.profile}>
      <div class={community.profileLayout}>
        <Lists lists={data().lists} total={data().total} active={props.filters.list} />
        <section aria-labelledby="saved">
          <h1 id="saved">{selected()?.name ?? 'Bookmarks'}</h1>
          <p class={community.hint}>
            <LockIcon /> Only you can see your bookmarks and reading lists.
          </p>
          <search>
            <form action="/bookmarks" method="get" class={styles.search}>
              {props.filters.list && <input type="hidden" name="list" value={props.filters.list} />}
              {props.filters.kind && <input type="hidden" name="kind" value={props.filters.kind} />}
              <TextInput
                block
                type="search"
                aria-label="Search bookmarks"
                placeholder="Search bookmarks"
                leadingVisual={SearchIcon}
                name="q"
                maxlength={100}
                defaultValue={props.filters.q ?? ''}
              />
              <Button type="submit">Search</Button>
            </form>
          </search>
          <PostTabs kind={props.filters.kind} href={kind => bookmarksUrl({...props.filters, kind})} />
          {(props.archive || props.filters.q) && (
            <div class={community.filters}>
              {props.archive && <a href={bookmarksUrl(props.filters)}>Latest bookmarks</a>}
              {props.filters.q && <a href={bookmarksUrl({...props.filters, q: null})}>Clear search</a>}
            </div>
          )}
          {error() && <p role="alert">{error()}</p>}
          <For each={data().items} keyed={item => item.kind + item.id}>
            {item => <SavedRow item={item()} refresh={refresh} />}
          </For>
          {!data().items.length && (
            <div class={community.empty}>
              <BookmarkIcon size={32} />
              {props.filters.q || props.filters.kind || props.archive ? (
                <>
                  <h2>No matching bookmarks</h2>
                  <a href={bookmarksUrl({list: props.filters.list})}>Clear filters</a>
                </>
              ) : selected() ? (
                <>
                  <h2>This list is empty</h2>
                  <p>Choose Lists on a saved post to add it here.</p>
                  <LinkButton href="/bookmarks">All bookmarks</LinkButton>
                </>
              ) : (
                <>
                  <h2>No bookmarks yet</h2>
                  <p>Choose Save on an article or discussion to read it later.</p>
                  <LinkButton href="/">Explore posts</LinkButton>
                </>
              )}
            </div>
          )}
          {data().next && (
            <div class={community.more}>
              <LinkButton href={bookmarksUrl({...props.filters, cursor: data().next})}>Older bookmarks</LinkButton>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
