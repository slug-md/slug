import {
  BookIcon,
  CommentDiscussionIcon,
  CommentIcon,
  HashIcon,
  PeopleIcon,
  PlusIcon,
  RssIcon,
  XIcon,
} from '@primer/octicons-react'
import {LinkButton} from '@primer/react'
import {useState} from 'react'
import {feedUrl, postUrl} from './urls'
import {loginUrl, type Session} from './api'
import type {Discussion, Feed, FollowingList} from './model'
import {DiscoverAuthors, FollowedAuthor} from './Following'
import {ArticlePreview, Author, Topic} from './shared'
import {ForumReactions} from './ForumReactions'
import styles from './Community.module.css'
import garden from './garden.svg?url'

function DiscussionRow({item: initial, session, filters}: {item: Discussion; session: Session; filters: Filters}) {
  const [item, setItem] = useState(initial)
  const href = postUrl(item.id, item.title)
  return (
    <article className={styles.entry}>
      <Author author={item.author} createdAt={item.createdAt} locked={item.locked} />
      <h2 className={styles.title}>
        <a href={href}>{item.title}</a>
      </h2>
      <p className={styles.excerpt}>{item.excerpt}</p>
      <div className={styles.actions}>
        {item.topic && <Topic name={item.topic} filters={filters} />}
        <ForumReactions post={item} session={session} onChange={value => setItem({...item, ...value})} />
        <a className={styles.stat} href={href + '#comments'}>
          <CommentIcon />
          {item.commentCount} {item.commentCount === 1 ? 'comment' : 'comments'}
        </a>
      </div>
    </article>
  )
}

const tabs = [
  {kind: null, label: 'All posts', Icon: RssIcon},
  {kind: 'discussion', label: 'Discussions', Icon: CommentDiscussionIcon},
  {kind: 'article', label: 'Articles', Icon: BookIcon},
]

export interface Filters {
  scope: 'following' | null
  kind: string | null
  topic: string | null
  q: string | null
}

function EmptyFeed({filters}: {filters: Filters}) {
  const {q, topic, kind, scope} = filters
  const Icon = kind === 'article' ? BookIcon : CommentDiscussionIcon
  const posts = kind === 'article' ? 'articles' : scope && !kind ? 'posts' : 'discussions'
  return (
    <div className={styles.empty}>
      <Icon size={32} />
      <h2>{q || topic ? 'No matching posts' : 'No ' + posts + ' yet'}</h2>
      {q || topic ? (
        <a href={feedUrl({kind, scope})}>Clear filters</a>
      ) : scope ? (
        <p>New {posts} from the authors you follow will appear here.</p>
      ) : kind === 'article' ? (
        <p>Articles from participating blogs will appear here.</p>
      ) : (
        <p>Start the first discussion with a new post.</p>
      )}
    </div>
  )
}

export function Timeline({
  feed,
  authors,
  session,
  filters,
  archive,
}: {
  feed: Feed
  authors: FollowingList | null
  session: Session
  filters: Filters
  archive: boolean
}) {
  const {q, topic, kind} = filters
  return (
    <main className={styles.layout}>
      <section aria-labelledby="feed">
        <div className={styles.row}>
          <h1 id="feed">{authors ? 'Following' : archive ? 'Older posts' : 'Latest posts'}</h1>
          {authors ? (
            <LinkButton leadingVisual={PeopleIcon} href="/following/authors">
              Manage authors
            </LinkButton>
          ) : (
            <LinkButton
              variant="primary"
              leadingVisual={PlusIcon}
              href={session.viewer ? '/new' : loginUrl({create: true})}
            >
              New post
            </LinkButton>
          )}
        </div>
        <nav className={styles.tabs} aria-label="Post type">
          {tabs.map(tab => (
            <a
              key={tab.label}
              href={feedUrl({...filters, kind: tab.kind})}
              aria-current={tab.kind === kind ? 'page' : undefined}
            >
              <tab.Icon />
              {tab.label}
            </a>
          ))}
        </nav>
        {archive && (
          <div className={styles.filters}>
            <a href={feedUrl({...filters})}>Latest posts</a>
          </div>
        )}
        {(q || topic) && (
          <div className={styles.filters}>
            {q && (
              <a href={feedUrl({...filters, q: null})}>
                Search for “{q}” <XIcon aria-label="Clear search" />
              </a>
            )}
            {topic && (
              <a href={feedUrl({...filters, topic: null})}>
                #{topic} <XIcon aria-label="Clear topic" />
              </a>
            )}
          </div>
        )}
        {feed.items.map(item =>
          item.kind === 'article' ? (
            <ArticlePreview key={item.kind + item.id} item={item} filters={filters} />
          ) : (
            <DiscussionRow key={item.kind + item.id} item={item} session={session} filters={filters} />
          ),
        )}
        {feed.items.length === 0 && (authors?.total === 0 ? <DiscoverAuthors /> : <EmptyFeed filters={filters} />)}
        {feed.next && (
          <div className={styles.more}>
            <LinkButton href={feedUrl({...filters, cursor: feed.next})}>Older posts</LinkButton>
          </div>
        )}
      </section>
      <aside>
        {authors && authors.total > 0 ? (
          <section className={styles.followed}>
            <h2>
              Authors you follow <span>{authors.total}</span>
            </h2>
            <ul className={styles.authors}>
              {authors.items.map(author => (
                <li key={author.id}>
                  <FollowedAuthor author={author} />
                </li>
              ))}
            </ul>
            {authors.next && <a href="/following/authors">View all authors</a>}
          </section>
        ) : (
          <section className={styles.about}>
            <img className={styles.garden} src={garden} alt="" width={300} height={108} />
            <h2>About this community</h2>
            <p>
              A place for people who write and build on the web. Share your work, ask questions and talk about blogging
              with Slug.
            </p>
          </section>
        )}
        {feed.topics.length > 0 && (
          <nav className={styles.topics} aria-label="Popular topics">
            <h2>Popular topics</h2>
            {feed.topics.map(item => (
              <a
                key={item.topic}
                href={feedUrl({...filters, topic: topic === item.topic ? null : item.topic})}
                aria-current={topic === item.topic ? 'true' : undefined}
              >
                <HashIcon /> {item.topic} <span>{item.count}</span>
              </a>
            ))}
          </nav>
        )}
      </aside>
    </main>
  )
}
