import {useRef, useState} from 'react'
import {ArrowUpRightIcon, BookmarkIcon, ListUnorderedIcon, LockIcon, PlusIcon, SearchIcon} from '@primer/octicons-react'
import {Button, LinkButton, TextInput} from '@primer/react'
import {request, type Session} from './api'
import {BookmarkButton, ListForm} from './BookmarkButton'
import {Header} from './Header'
import {Metadata} from './Metadata'
import type {ListOverview, SavedEntry, SavedFeed} from './model'
import {Author, PostTabs, RenderTime, SignIn, Timestamp, Topic, useHydrated} from './shared'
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
        <main className={community.page}>
          <div className={community.empty}>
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

function Lists({lists, total, active}: ListOverview & {active: string | null}) {
  const ready = useHydrated()
  const [editing, setEditing] = useState<'create' | 'rename' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selected = lists.find(list => list.id === active)

  async function manage(action: 'create' | 'rename' | 'delete', name?: string) {
    if (busy) return
    if (action === 'delete' && !window.confirm('Delete “' + selected?.name + '”? Your bookmarks will be kept.')) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{listId?: string}>('/api/bookmarks', {
        action,
        name,
        listId: action === 'create' ? undefined : active,
      })
      if (action === 'rename') location.reload()
      else location.assign(bookmarksUrl({list: result.listId ?? null}))
      return true
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <aside className={styles.sidebar}>
      <h2>Reading lists</h2>
      <nav className={styles.lists} aria-label="Reading lists">
        <a href="/bookmarks" aria-current={!active ? 'page' : undefined}>
          <BookmarkIcon /> All bookmarks <span aria-hidden="true">{total}</span>
        </a>
        {lists.map(list => (
          <a key={list.id} href={bookmarksUrl({list: list.id})} aria-current={active === list.id ? 'page' : undefined}>
            <ListUnorderedIcon /> {list.name} <span aria-hidden="true">{list.count}</span>
          </a>
        ))}
      </nav>
      {editing ? (
        <ListForm
          initial={editing === 'rename' ? selected?.name : undefined}
          busy={busy}
          onSubmit={name => manage(editing, name)}
          onCancel={() => {
            setEditing(null)
            setError('')
          }}
        />
      ) : (
        <>
          <Button block leadingVisual={PlusIcon} disabled={!ready || busy} onClick={() => setEditing('create')}>
            New list
          </Button>
          {selected && (
            <div className={styles.controls}>
              <Button variant="invisible" size="small" disabled={!ready || busy} onClick={() => setEditing('rename')}>
                Rename list
              </Button>
              <Button variant="invisible" size="small" disabled={!ready || busy} onClick={() => manage('delete')}>
                Delete list
              </Button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </aside>
  )
}

function SavedRow({item, refresh}: {item: SavedEntry; refresh: () => void}) {
  const {kind, id, title} = item
  const external = kind === 'article' && !item.readable
  const href = kind === 'discussion' ? postUrl(id, title) : item.readable ? articleUrl(id, title) : item.canonicalUrl!
  return (
    <article className={community.entry}>
      <div className={community.row}>
        <Author author={item.author} />
        <span className={community.stat}>
          Saved <Timestamp time={item.savedAt} />
        </span>
      </div>
      <h2 className={community.title}>
        <a href={href} rel={external ? 'ugc noreferrer' : undefined}>
          {title}
          {external && (
            <>
              {' '}
              <ArrowUpRightIcon />
            </>
          )}
        </a>
      </h2>
      {item.excerpt && <p className={community.excerpt}>{item.excerpt}</p>}
      <div className={community.actions}>
        <span className={community.stat}>{kind === 'article' ? 'Article' : 'Discussion'}</span>
        {item.topics.map(name => (
          <Topic name={name} key={name} />
        ))}
        <BookmarkButton entry={item} onChange={refresh} />
      </div>
    </article>
  )
}

function Collection({library, filters, archive}: SignedIn) {
  const [data, setData] = useState(library)
  const [error, setError] = useState('')
  const version = useRef(0)
  const {q, kind, list} = filters
  const selected = data.lists.find(item => item.id === list)

  async function refresh() {
    const current = ++version.current
    setError('')
    try {
      const next = await request<Library>('/api/bookmarks' + location.search)
      if (current === version.current) setData(next)
    } catch (e) {
      if (current === version.current) setError((e as Error).message)
    }
  }

  return (
    <main className={community.profile}>
      <div className={community.profileLayout}>
        <Lists lists={data.lists} total={data.total} active={list} />
        <section aria-labelledby="saved">
          <h1 id="saved">{selected?.name ?? 'Bookmarks'}</h1>
          <p className={community.hint}>
            <LockIcon /> Only you can see your bookmarks and reading lists.
          </p>
          <search>
            <form action="/bookmarks" method="get" className={styles.search}>
              {list && <input type="hidden" name="list" value={list} />}
              {kind && <input type="hidden" name="kind" value={kind} />}
              <TextInput
                block
                type="search"
                aria-label="Search bookmarks"
                placeholder="Search bookmarks"
                leadingVisual={SearchIcon}
                name="q"
                maxLength={100}
                defaultValue={q ?? ''}
              />
              <Button type="submit">Search</Button>
            </form>
          </search>
          <PostTabs kind={kind} href={kind => bookmarksUrl({...filters, kind})} />
          {(archive || q) && (
            <div className={community.filters}>
              {archive && <a href={bookmarksUrl(filters)}>Latest bookmarks</a>}
              {q && <a href={bookmarksUrl({...filters, q: null})}>Clear search</a>}
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {data.items.map(item => (
            <SavedRow key={item.kind + item.id} item={item} refresh={refresh} />
          ))}
          {!data.items.length && (
            <div className={community.empty}>
              <BookmarkIcon size={32} />
              {q || kind || archive ? (
                <>
                  <h2>No matching bookmarks</h2>
                  <a href={bookmarksUrl({list})}>Clear filters</a>
                </>
              ) : selected ? (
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
          {data.next && (
            <div className={community.more}>
              <LinkButton href={bookmarksUrl({...filters, cursor: data.next})}>Older bookmarks</LinkButton>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
