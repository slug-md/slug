import {useState} from 'react'
import {ArrowLeftIcon, SearchIcon} from '@primer/octicons-react'
import {Button, LinkButton, TextInput} from '@primer/react'
import type {Session} from './api'
import {FollowTopic} from './FollowButton'
import {Header} from './Header'
import {Metadata} from './Metadata'
import type {TopicList, TopicSummary} from './model'
import {RenderTime, Timestamp} from './shared'
import {topicUrl} from './urls'
import styles from './Community.module.css'
import local from './Topics.module.css'

export function TopicStats({item}: {item: TopicSummary}) {
  if (!item.count) return <p className={local.stats}>No posts available</p>
  return (
    <p className={local.stats}>
      {item.count} {item.count === 1 ? 'post' : 'posts'}
      {item.latest !== null && (
        <>
          {' '}
          · Latest <Timestamp time={item.latest} />
        </>
      )}
    </p>
  )
}

function TopicRows({
  items,
  signedIn,
  onChange,
}: {
  items: TopicSummary[]
  signedIn: boolean
  onChange?: (following: boolean) => void
}) {
  return (
    <ul className={local.list}>
      {items.map(item => (
        <li key={item.topic}>
          <div>
            {item.count ? (
              <a className={local.name} href={topicUrl(item.topic)}>
                #{item.topic}
              </a>
            ) : (
              <strong className={local.name}>#{item.topic}</strong>
            )}
            <TopicStats item={item} />
          </div>
          {signedIn && <FollowTopic item={item} onChange={onChange} />}
        </li>
      ))}
    </ul>
  )
}

export function SuggestedTopics({items}: {items: TopicSummary[]}) {
  const [selected, setSelected] = useState(0)
  return (
    <section aria-labelledby="suggestions" className={local.suggestions}>
      <h2 id="suggestions">Find posts for your feed</h2>
      <p>Follow a topic to see new articles and discussions about it, or follow an author from their profile.</p>
      {items.length > 0 && (
        <>
          <h3>Popular topics</h3>
          <TopicRows items={items} signedIn onChange={active => setSelected(n => n + (active ? 1 : -1))} />
        </>
      )}
      <div className={styles.actions}>
        {selected > 0 && (
          <LinkButton variant="primary" href="/following">
            View your feed
          </LinkButton>
        )}
        <a href="/topics">Browse all topics</a>
        <a href="/">Explore posts</a>
      </div>
    </section>
  )
}

interface Props {
  session: Session
  list: TopicList
  q: string
  following: boolean
  archive: boolean
  canonical: string
  now: number
}

export function TopicsPage({session, list, q, following, archive, canonical, now}: Props) {
  const path = following ? '/following/topics' : '/topics'
  const heading = following ? 'Topics you follow' : 'Topics'
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  const first = path + (q ? '?' + params : '')
  if (list.next) params.set('cursor', list.next)
  return (
    <RenderTime value={now}>
      <Metadata
        title={heading}
        canonical={following || archive || q ? undefined : canonical}
        noindex={following || archive || !!q}
        description={following ? undefined : 'Explore articles and discussions by topic on Slug Community.'}
      />
      <Header session={session} topics following={following} />
      <main className={styles.page}>
        {following && (
          <a className={styles.back} href="/following">
            <ArrowLeftIcon /> Back to Following
          </a>
        )}
        <div className={styles.row}>
          <h1>{heading}</h1>
          {following ? (
            <LinkButton href="/topics">Browse topics</LinkButton>
          ) : (
            session.viewer && <LinkButton href="/following/topics">Manage topics</LinkButton>
          )}
        </div>
        <p className={local.intro}>
          {following
            ? 'Only you can see this list. Posts from these topics appear in Following.'
            : 'Explore articles and discussions by subject. Follow topics to add their posts to your feed.'}
        </p>
        <search>
          <form method="get" action={path} className={local.search}>
            <label className={styles.visuallyHidden} htmlFor="topic-search">
              Search topics
            </label>
            <TextInput
              id="topic-search"
              type="search"
              block
              name="q"
              placeholder="Search topics"
              defaultValue={q}
              maxLength={100}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              leadingVisual={SearchIcon}
            />
            <Button type="submit">Search</Button>
          </form>
        </search>
        <div className={local.summary}>
          <span>
            {list.total} {list.total === 1 ? 'topic' : 'topics'}
          </span>
          {q && <a href={path}>Clear search</a>}
          {archive && <a href={first}>First page</a>}
        </div>
        {list.items.length ? (
          <TopicRows items={list.items} signedIn={!!session.viewer} />
        ) : (
          <div className={styles.empty}>
            <h2>{q ? 'No matching topics' : following ? 'You haven’t followed any topics yet' : 'No topics yet'}</h2>
            {following && !q && <a href="/topics">Find a topic to follow</a>}
          </div>
        )}
        {list.next && (
          <div className={styles.more}>
            <LinkButton href={path + '?' + params}>More topics</LinkButton>
          </div>
        )}
      </main>
    </RenderTime>
  )
}
