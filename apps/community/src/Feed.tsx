import {
  ArrowLeftIcon,
  BookIcon,
  CommentDiscussionIcon,
  CommentIcon,
  HashIcon,
  PeopleIcon,
  PlusIcon,
  XIcon,
} from './controls/Icons'
import {LinkButton} from './controls/Fields'
import {createMemo, createStore, For} from 'solid-js'
import {feedUrl, postUrl} from './urls'
import {loginUrl, type Session} from './api'
import type {Discussion, Feed, FollowingList, TopicInfo, TopicList, TopicSummary} from './model'
import {FollowedAuthor} from './Following'
import {FollowTopic} from './FollowButton'
import {SuggestedTopics, TopicStats} from './Topics'
import {ArticlePreview, Author, PostTabs, Topic} from './shared'
import {ForumReactions} from './ForumReactions'
import {BookmarkButton} from './BookmarkButton'
import styles from './Community.module.css'
import garden from './garden.svg?url'

function DiscussionRow(props: {initial: Discussion; session: Session; filters: Filters}) {
  // Each For row owns a local copy of the initial engagement until it unmounts.
  const [item, setItem] = createStore(props.initial)
  const href = createMemo(() => postUrl(item.id, item.title))
  return (
    <article class={styles.entry}>
      <Author author={item.author} createdAt={item.createdAt} locked={item.locked} />
      <h2 class={styles.title}>
        <a href={href()}>{item.title}</a>
      </h2>
      <p class={styles.excerpt}>{item.excerpt}</p>
      <div class={styles.actions}>
        {item.topic && <Topic name={item.topic} filters={props.filters} />}
        <ForumReactions
          post={item}
          session={props.session}
          onChange={value =>
            setItem(current => {
              Object.assign(current, value)
            })
          }
        />
        <a class={styles.stat} href={href() + '#comments'}>
          <CommentIcon />
          {item.commentCount} {item.commentCount === 1 ? 'comment' : 'comments'}
        </a>
        {props.session.viewer && <BookmarkButton entry={item} />}
      </div>
    </article>
  )
}

export interface Filters {
  scope: 'following' | null
  kind: string | null
  topic: string | null
  q: string | null
}

function EmptyFeed(props: {filters: Filters}) {
  const filtered = () => props.filters.q || props.filters.topic
  const posts = () =>
    props.filters.kind === 'article' ? 'articles' : props.filters.scope && !props.filters.kind ? 'posts' : 'discussions'
  return (
    <div class={styles.empty}>
      {props.filters.kind === 'article' ? <BookIcon size={32} /> : <CommentDiscussionIcon size={32} />}
      <h2>{filtered() ? 'No matching posts' : 'No ' + posts() + ' yet'}</h2>
      {filtered() ? (
        <a href={feedUrl({kind: props.filters.kind, scope: props.filters.scope})}>Clear filters</a>
      ) : props.filters.scope ? (
        <p>New {posts()} from authors and topics you follow will appear here.</p>
      ) : props.filters.kind === 'article' ? (
        <p>Articles from participating blogs will appear here.</p>
      ) : (
        <p>Start the first discussion with a new post.</p>
      )}
    </div>
  )
}

export interface TimelineProps {
  data: Feed
  authors: FollowingList | null
  followed: TopicList | null
  info: TopicInfo | null
  suggestions: TopicSummary[]
  session: Session
  filters: Filters
  archive: boolean
}

export function Timeline(props: TimelineProps) {
  const discover = () =>
    props.authors && !props.archive && !props.filters.q && !props.filters.topic && !props.filters.kind
  return (
    <main class={styles.layout}>
      <section aria-labelledby="feed">
        {props.info && (
          <a class={styles.back} href="/topics">
            <ArrowLeftIcon /> All topics
          </a>
        )}
        <div class={styles.row}>
          {props.info ? (
            <div>
              <h1 id="feed">#{props.info.topic}</h1>
              <TopicStats item={props.info} />
            </div>
          ) : (
            <h1 id="feed">{props.authors ? 'Following' : props.archive ? 'Older posts' : 'Latest posts'}</h1>
          )}
          {props.authors ? (
            <div class={styles.manage}>
              <LinkButton size="small" leadingVisual={PeopleIcon} href="/following/authors">
                Manage authors
              </LinkButton>
              <LinkButton size="small" leadingVisual={HashIcon} href="/following/topics">
                Manage topics
              </LinkButton>
            </div>
          ) : (
            <div class={styles.manage}>
              {props.info &&
                (props.session.viewer ? (
                  <FollowTopic item={props.info} />
                ) : (
                  <LinkButton size="small" href={loginUrl({topic: props.info.topic})}>
                    Sign in to follow
                  </LinkButton>
                ))}
              <LinkButton
                variant="primary"
                leadingVisual={PlusIcon}
                size={props.info ? 'small' : 'medium'}
                href={
                  props.session.viewer
                    ? props.info
                      ? '/new?topic=' + encodeURIComponent(props.info.topic)
                      : '/new'
                    : loginUrl({create: true, topic: props.info?.topic})
                }
              >
                New post
              </LinkButton>
            </div>
          )}
        </div>
        <PostTabs kind={props.filters.kind} href={kind => feedUrl({...props.filters, kind})} />
        {props.archive && (
          <div class={styles.filters}>
            <a href={feedUrl({...props.filters})}>Latest posts</a>
          </div>
        )}
        {(props.filters.q || (props.filters.topic && !props.info)) && (
          <div class={styles.filters}>
            {props.filters.q && (
              <a href={feedUrl({...props.filters, q: null})}>
                Search for “{props.filters.q}” <XIcon aria-label="Clear search" />
              </a>
            )}
            {props.filters.topic && !props.info && (
              <a href={feedUrl({...props.filters, topic: null})}>
                #{props.filters.topic} <XIcon aria-label="Clear topic" />
              </a>
            )}
          </div>
        )}
        <For each={props.data.items}>
          {item =>
            item.kind === 'article' ? (
              <ArticlePreview
                item={item}
                filters={props.filters}
                bookmark={props.session.viewer && <BookmarkButton entry={item} />}
              />
            ) : (
              <DiscussionRow initial={item} session={props.session} filters={props.filters} />
            )
          }
        </For>
        {props.data.items.length === 0 &&
          (discover() ? <SuggestedTopics items={props.suggestions} /> : <EmptyFeed filters={props.filters} />)}
        {props.data.next && (
          <div class={styles.more}>
            <LinkButton href={feedUrl({...props.filters, cursor: props.data.next})}>Older posts</LinkButton>
          </div>
        )}
      </section>
      <aside>
        {props.info && (
          <section class={styles.followed}>
            <h2>Active authors</h2>
            <ul class={styles.authors}>
              <For each={props.info.authors}>
                {author => (
                  <li>
                    <Author author={author} />
                  </li>
                )}
              </For>
            </ul>
          </section>
        )}
        {props.followed && props.followed.total > 0 && (
          <section class={styles.followed}>
            <h2>
              Topics you follow <span>{props.followed.total}</span>
            </h2>
            <div class={styles.actions}>
              <For each={props.followed.items}>
                {item =>
                  item.count ? <Topic name={item.topic} filters={props.filters} /> : <span>#{item.topic}</span>
                }
              </For>
            </div>
            {props.followed.next && <a href="/following/topics">View all topics</a>}
          </section>
        )}
        {props.authors && props.authors.total > 0 && (
          <section class={styles.followed}>
            <h2>
              Authors you follow <span>{props.authors.total}</span>
            </h2>
            <ul class={styles.authors}>
              <For each={props.authors.items}>
                {author => (
                  <li>
                    <FollowedAuthor author={author} />
                  </li>
                )}
              </For>
            </ul>
            {props.authors.next && <a href="/following/authors">View all authors</a>}
          </section>
        )}
        {!props.info && !props.authors?.total && !props.followed?.total && (
          <section class={styles.about}>
            <img class={styles.garden} src={garden} alt="" width={300} height={108} />
            <h2>About this community</h2>
            <p>
              A place for people who write and build on the web. Share your work, ask questions and talk about blogging
              with Slug.
            </p>
          </section>
        )}
        {props.data.topics.length > 0 && (
          <nav class={styles.topics} aria-label="Popular topics">
            <h2>Popular topics</h2>
            <For each={props.data.topics}>
              {item => (
                <a
                  href={feedUrl({...props.filters, topic: props.filters.topic === item.topic ? null : item.topic})}
                  aria-current={props.filters.topic === item.topic ? 'true' : undefined}
                >
                  <HashIcon /> {item.topic} <span>{item.count}</span>
                </a>
              )}
            </For>
            <a href="/topics">Browse all topics</a>
          </nav>
        )}
      </aside>
    </main>
  )
}
