import {For} from 'solid-js'
import {ArrowLeftIcon, PeopleIcon} from './controls/Icons'
import {LinkButton} from './controls/Fields'
import type {Session} from './api'
import {FollowButton} from './FollowButton'
import {Header} from './Header'
import {Metadata} from './Metadata'
import type {FollowingList} from './model'
import {Author, SignIn} from './shared'
import styles from './Community.module.css'

export function FollowingSignIn(props: {session: Session}) {
  return (
    <>
      <Metadata title="Following" noindex />
      <Header session={props.session} following />
      <main class={styles.page}>
        <div class={styles.empty}>
          <PeopleIcon size={32} />
          <h1>Following</h1>
          <p>Sign in to see articles and discussions from the authors and topics you follow.</p>
          <SignIn demo={props.session.demo} following />
        </div>
      </main>
    </>
  )
}

export function DiscoverAuthors() {
  return (
    <div class={styles.empty}>
      <PeopleIcon size={32} />
      <h2>Follow your first author</h2>
      <p>Choose Follow on a profile, article or discussion to see that author’s posts here.</p>
      <LinkButton href="/">Explore posts</LinkButton>
    </div>
  )
}

export function FollowedAuthor(props: {author: FollowingList['items'][number]}) {
  return (
    <>
      {props.author.login ? (
        <Author author={{...props.author, login: props.author.login}} />
      ) : (
        <span class={styles.author}>Unavailable author #{props.author.id}</span>
      )}
    </>
  )
}

export function AuthorsPage(props: {session: Session; list: FollowingList; archive: boolean}) {
  return (
    <>
      <Metadata title="Authors you follow" noindex />
      <Header session={props.session} following />
      <main class={styles.page}>
        <a class={styles.back} href="/following">
          <ArrowLeftIcon /> Back to Following
        </a>
        <h1>Authors you follow</h1>
        <p class={styles.hint}>
          Only you can see this list. Posts that match a topic you follow will stay in your feed.
        </p>
        {props.archive && (
          <div class={styles.filters}>
            <a href="/following/authors">Recently followed</a>
          </div>
        )}
        {!props.list.total ? (
          <DiscoverAuthors />
        ) : (
          <ul class={styles.authors}>
            <For each={props.list.items}>
              {author => (
                <li class={styles.row}>
                  <FollowedAuthor author={author} />
                  <FollowButton author={author} initial />
                </li>
              )}
            </For>
          </ul>
        )}
        {props.list.next && (
          <div class={styles.more}>
            <LinkButton href={'/following/authors?cursor=' + encodeURIComponent(props.list.next)}>
              More authors
            </LinkButton>
          </div>
        )}
      </main>
    </>
  )
}
