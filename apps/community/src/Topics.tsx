import {createSignal, For} from 'solid-js'
import {ArrowLeftIcon, SearchIcon} from './controls/Icons'
import {Button, LinkButton, TextInput} from './controls/Fields'
import type {Session} from './api'
import {FollowTopic} from './FollowButton'
import {Header} from './Header'
import {Metadata} from './Metadata'
import type {TopicList, TopicSummary} from './model'
import {RenderTime, Timestamp} from './shared'
import {topicUrl} from './urls'
import styles from './Community.module.css'
import local from './Topics.module.css'

export function TopicStats(props: {item: TopicSummary}) {
  return (
    <p class={local.stats}>
      {!props.item.count ? (
        'No posts available'
      ) : (
        <>
          {props.item.count} {props.item.count === 1 ? 'post' : 'posts'}
          {props.item.latest !== null && (
            <>
              {' '}
              · Latest <Timestamp time={props.item.latest} />
            </>
          )}
        </>
      )}
    </p>
  )
}

function TopicRows(props: {items: TopicSummary[]; signedIn: boolean; onChange?: (following: boolean) => void}) {
  return (
    <ul class={local.list}>
      <For each={props.items}>
        {item => (
          <li>
            <div>
              {item.count ? (
                <a class={local.name} href={topicUrl(item.topic)}>
                  #{item.topic}
                </a>
              ) : (
                <strong class={local.name}>#{item.topic}</strong>
              )}
              <TopicStats item={item} />
            </div>
            {props.signedIn && <FollowTopic item={item} onChange={props.onChange} />}
          </li>
        )}
      </For>
    </ul>
  )
}

export function SuggestedTopics(props: {items: TopicSummary[]}) {
  const [selected, setSelected] = createSignal(0)
  return (
    <section aria-labelledby="suggestions" class={local.suggestions}>
      <h2 id="suggestions">Find posts for your feed</h2>
      <p>Follow a topic to see new articles and discussions about it, or follow an author from their profile.</p>
      {props.items.length > 0 && (
        <>
          <h3>Popular topics</h3>
          <TopicRows items={props.items} signedIn onChange={active => setSelected(n => n + (active ? 1 : -1))} />
        </>
      )}
      <div class={styles.actions}>
        {selected() > 0 && (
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

export function TopicsPage(props: Props) {
  const path = () => (props.following ? '/following/topics' : '/topics')
  const noindex = () => props.following || props.archive || !!props.q
  const heading = () => (props.following ? 'Topics you follow' : 'Topics')
  function href(cursor?: string) {
    const params = new URLSearchParams()
    if (props.q) params.set('q', props.q)
    if (cursor) params.set('cursor', cursor)
    return path() + (params.size ? '?' + params : '')
  }
  return (
    <RenderTime value={props.now}>
      <Metadata
        title={heading()}
        canonical={noindex() ? undefined : props.canonical}
        noindex={noindex()}
        description={props.following ? undefined : 'Explore articles and discussions by topic on Slug Community.'}
      />
      <Header session={props.session} topics following={props.following} />
      <main class={styles.page}>
        {props.following && (
          <a class={styles.back} href="/following">
            <ArrowLeftIcon /> Back to Following
          </a>
        )}
        <div class={styles.row}>
          <h1>{heading()}</h1>
          {props.following ? (
            <LinkButton href="/topics">Browse topics</LinkButton>
          ) : (
            props.session.viewer && <LinkButton href="/following/topics">Manage topics</LinkButton>
          )}
        </div>
        <p class={local.intro}>
          {props.following
            ? 'Only you can see this list. Posts from these topics appear in Following.'
            : 'Explore articles and discussions by subject. Follow topics to add their posts to your feed.'}
        </p>
        <search>
          <form method="get" action={path()} class={local.search}>
            <label class={styles.visuallyHidden} for="topic-search">
              Search topics
            </label>
            <TextInput
              id="topic-search"
              type="search"
              block
              name="q"
              placeholder="Search topics"
              defaultValue={props.q}
              maxlength={100}
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
              leadingVisual={SearchIcon}
            />
            <Button type="submit">Search</Button>
          </form>
        </search>
        <div class={local.summary}>
          <span>
            {props.list.total} {props.list.total === 1 ? 'topic' : 'topics'}
          </span>
          {props.q && <a href={path()}>Clear search</a>}
          {props.archive && <a href={href()}>First page</a>}
        </div>
        {props.list.items.length ? (
          <TopicRows items={props.list.items} signedIn={!!props.session.viewer} />
        ) : (
          <div class={styles.empty}>
            <h2>
              {props.q
                ? 'No matching topics'
                : props.following
                  ? 'You haven’t followed any topics yet'
                  : 'No topics yet'}
            </h2>
            {props.following && !props.q && <a href="/topics">Find a topic to follow</a>}
          </div>
        )}
        {props.list.next && (
          <div class={styles.more}>
            <LinkButton href={href(props.list.next)}>More topics</LinkButton>
          </div>
        )}
      </main>
    </RenderTime>
  )
}
