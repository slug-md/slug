import {ArrowLeftIcon, PeopleIcon} from '@primer/octicons-react'
import {LinkButton} from '@primer/react'
import type {Session} from './api'
import {FollowButton} from './FollowButton'
import {Header} from './Header'
import {Metadata} from './Metadata'
import type {FollowingList} from './model'
import {Author, SignIn} from './shared'
import styles from './Community.module.css'

export function FollowingSignIn({session}: {session: Session}) {
  return (
    <>
      <Metadata title="Following" noindex />
      <Header session={session} following />
      <main className={styles.page}>
        <div className={styles.empty}>
          <PeopleIcon size={32} />
          <h1>Following</h1>
          <p>Sign in to see articles and discussions from the authors and topics you follow.</p>
          <SignIn demo={session.demo} following />
        </div>
      </main>
    </>
  )
}

export function DiscoverAuthors() {
  return (
    <div className={styles.empty}>
      <PeopleIcon size={32} />
      <h2>Follow your first author</h2>
      <p>Choose Follow on a profile, article or discussion to see that author’s posts here.</p>
      <LinkButton href="/">Explore posts</LinkButton>
    </div>
  )
}

export function FollowedAuthor({author}: {author: FollowingList['items'][number]}) {
  return author.login ? (
    <Author author={{...author, login: author.login}} />
  ) : (
    <span className={styles.author}>Unavailable author #{author.id}</span>
  )
}

export function AuthorsPage({session, list, archive}: {session: Session; list: FollowingList; archive: boolean}) {
  return (
    <>
      <Metadata title="Authors you follow" noindex />
      <Header session={session} following />
      <main className={styles.page}>
        <a className={styles.back} href="/following">
          <ArrowLeftIcon /> Back to Following
        </a>
        <h1>Authors you follow</h1>
        <p className={styles.hint}>
          Only you can see this list. Posts that match a topic you follow will stay in your feed.
        </p>
        {archive && (
          <div className={styles.filters}>
            <a href="/following/authors">Recently followed</a>
          </div>
        )}
        {!list.total ? (
          <DiscoverAuthors />
        ) : (
          <ul className={styles.authors}>
            {list.items.map(author => (
              <li key={author.id} className={styles.row}>
                <FollowedAuthor author={author} />
                <FollowButton author={author} initial />
              </li>
            ))}
          </ul>
        )}
        {list.next && (
          <div className={styles.more}>
            <LinkButton href={'/following/authors?cursor=' + encodeURIComponent(list.next)}>More authors</LinkButton>
          </div>
        )}
      </main>
    </>
  )
}
