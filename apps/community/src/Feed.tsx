import {
  ArrowUpRightIcon,
  BookIcon,
  CommentDiscussionIcon,
  CommentIcon,
  HashIcon,
  PlusIcon,
  RssIcon,
  XIcon,
} from '@primer/octicons-react'
import {LinkButton} from '@primer/react'
import {useState} from 'react'
import {feedUrl, postUrl} from './urls'
import {loginUrl, type Session} from './api'
import type {Feed, FeedEntry} from './model'
import {Author, Topic} from './shared'
import {ForumReactions} from './ForumReactions'
import styles from './Community.module.css'
import garden from './garden.svg?url'

function FeedRow({item: initial, session}: {item: FeedEntry; session: Session}) {
  const [item, setItem] = useState(initial)
  const discussion = item.kind === 'discussion'
  const href = discussion ? postUrl(item.id, item.title) : item.canonicalUrl
  return (
    <article className={styles.entry}>
      <Author
        external={!discussion}
        author={item.author}
        createdAt={item.createdAt}
        locked={discussion && item.locked}
      />
      <h2 className={styles.title}>
        <a href={href} rel={discussion ? undefined : 'ugc noreferrer'}>
          {item.title}
          {!discussion && (
            <>
              {' '}
              <ArrowUpRightIcon />
            </>
          )}
        </a>
      </h2>
      <p className={styles.excerpt}>{item.excerpt}</p>
      <div className={styles.actions}>
        {item.topic && <Topic name={item.topic} />}
        {discussion ? (
          <>
            <ForumReactions post={item} session={session} onChange={value => setItem({...item, ...value})} />
            <a className={styles.stat} href={href + '#comments'}>
              <CommentIcon />
              {item.commentCount} {item.commentCount === 1 ? 'comment' : 'comments'}
            </a>
          </>
        ) : (
          <span className={styles.stat}>
            <BookIcon />
            {new URL(href).hostname}
          </span>
        )}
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
  kind: string | null
  topic: string | null
  q: string | null
}

export function Timeline({
  feed,
  session,
  filters,
  archive,
}: {
  feed: Feed
  session: Session
  filters: Filters
  archive: boolean
}) {
  const {q, topic, kind} = filters
  return (
    <main className={styles.layout}>
      <section aria-labelledby="feed">
        <div className={styles.row}>
          <h1 id="feed">{archive ? 'Older posts' : 'Latest posts'}</h1>
          <LinkButton
            variant="primary"
            leadingVisual={PlusIcon}
            href={session.viewer ? '/new' : loginUrl(undefined, true)}
          >
            New post
          </LinkButton>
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
        {feed.items.map(item => (
          <FeedRow key={item.kind + item.id} item={item} session={session} />
        ))}
        {feed.items.length === 0 && (
          <div className={styles.empty}>
            <CommentDiscussionIcon size={32} />
            <h2>{q || topic ? 'No matching posts' : kind === 'article' ? 'No articles yet' : 'No discussions yet'}</h2>
            {q || topic ? (
              <a href={feedUrl({kind})}>Clear filters</a>
            ) : kind === 'article' ? (
              <p>Articles from participating blogs will appear here.</p>
            ) : (
              <p>Start the first discussion with a new post.</p>
            )}
          </div>
        )}
        {feed.next && (
          <div className={styles.more}>
            <LinkButton href={feedUrl({...filters, cursor: feed.next})}>Older posts</LinkButton>
          </div>
        )}
      </section>
      <aside>
        <section className={styles.about}>
          <img className={styles.garden} src={garden} alt="" width={300} height={108} />
          <h2>About this community</h2>
          <p>
            A place for people who write and build on the web. Share your work, ask questions and talk about blogging
            with Slug.
          </p>
        </section>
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
