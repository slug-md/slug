import {useEffect, useRef, useState, type FormEvent} from 'react'
import {BookIcon, CommentDiscussionIcon, CommentIcon, LinkIcon, PencilIcon, PeopleIcon} from '@primer/octicons-react'
import {Button, LinkButton, TextInput, Textarea} from '@primer/react'
import {loginUrl, request} from './api'
import type {Activity, FollowStatus, Profile, Viewer} from './model'
import {FollowButton} from './FollowButton'
import {commentUrl, postUrl, profileUrl} from './urls'
import {ArticlePreview, Avatar, Back, Timestamp, useHydrated} from './shared'
import {Metadata} from './Metadata'
import styles from './Community.module.css'

type Details = Pick<Profile, 'bio' | 'website' | 'useGitHub'>

function ProfileForm({details, onClose}: {details: Details; onClose: (saved?: Details) => void}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bio = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    bio.current?.focus()
  }, [])

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    void persist({bio: fields.get('bio'), website: fields.get('website')})
  }

  async function persist(data: object) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await request<Details>('/api/profile', data)
      onClose(result)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <form aria-label="Edit profile" method="post" action="/api/profile" onSubmit={save} className={styles.composer}>
      <div>
        <label className={styles.label} htmlFor="bio">
          Bio
        </label>
        <Textarea
          ref={bio}
          block
          rows={4}
          maxLength={280}
          id="bio"
          name="bio"
          defaultValue={details.bio}
          disabled={busy}
          aria-describedby="bio-hint"
        />
        <p id="bio-hint" className={styles.hint}>
          Your profile is public. Use up to 280 characters.
        </p>
      </div>
      <div>
        <label className={styles.label} htmlFor="website">
          Website
        </label>
        <TextInput
          block
          type="url"
          autoComplete="url"
          id="website"
          name="website"
          defaultValue={details.website ?? ''}
          maxLength={2048}
          placeholder="https://example.com"
          disabled={busy}
          aria-describedby="website-hint"
        />
        <p id="website-hint" className={styles.hint}>
          Use an HTTPS link or leave this blank.
        </p>
      </div>
      {details.useGitHub ? (
        <p className={styles.hint}>Saving replaces your GitHub bio and website in Community only.</p>
      ) : (
        <Button type="button" variant="invisible" disabled={busy} onClick={() => void persist({useGitHub: true})}>
          Restore GitHub defaults
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      <div className={styles.submit}>
        <Button type="button" disabled={busy} onClick={() => onClose()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </form>
  )
}

function Contribution({item}: {item: Activity}) {
  if (item.kind === 'article') return <ArticlePreview item={item} />
  const post = postUrl(item.postId, item.title)
  const comment = item.kind === 'comment'
  return (
    <article className={styles.entry}>
      <div className={styles.stat}>
        {comment ? <CommentIcon /> : <CommentDiscussionIcon />}
        {comment ? 'Commented' : 'Started a discussion'} <span aria-hidden="true">·</span>{' '}
        <Timestamp time={item.createdAt} />
      </div>
      <h3 className={styles.title}>
        <a href={comment ? commentUrl(post, item.id) : post}>{item.title}</a>
      </h3>
      <p className={styles.excerpt}>{item.excerpt}</p>
    </article>
  )
}

interface ProfileProps {
  initial: Profile
  viewer: Viewer | null
  follow: FollowStatus
  archive: boolean
  canonical: string
}

export function ProfilePage({initial, viewer, follow, archive, canonical}: ProfileProps) {
  const {author, postCount, commentCount, articleCount, items, next} = initial
  const own = viewer?.id === author.id
  const [followerCount, setFollowerCount] = useState(follow.followerCount)
  const ready = useHydrated()
  const [details, setDetails] = useState<Details>(initial)
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState('')
  const edit = useRef<HTMLButtonElement>(null)
  const handle = '@' + author.login
  function close(saved?: Details) {
    if (saved) {
      setDetails(saved)
      setMessage(saved.useGitHub ? 'GitHub defaults restored.' : 'Profile saved.')
    }
    setEditing(false)
    requestAnimationFrame(() => edit.current?.focus())
  }
  return (
    <main className={styles.profile}>
      <Metadata
        title={handle}
        description={details.bio || 'Articles, discussions and comments by ' + handle + ' on Slug Community.'}
        canonical={canonical}
        noindex={!articleCount && !postCount && !commentCount}
      />
      <Back />
      <div className={styles.profileLayout}>
        <section aria-labelledby="profile-name">
          <div className={styles.profileName}>
            <Avatar id={author.id} src={initial.avatarUrl} />
            <div>
              <h1 id="profile-name">{initial.name ?? handle}</h1>
              {initial.name && <p className={styles.handle}>{handle}</p>}
            </div>
          </div>
          {editing ? (
            <ProfileForm details={details} onClose={close} />
          ) : (
            <div className={styles.details}>
              {details.bio && <p>{details.bio}</p>}
              {details.website && (
                <a href={details.website} rel="ugc noreferrer">
                  <LinkIcon />
                  {details.website}
                </a>
              )}
              <span className={styles.stat}>
                <PeopleIcon /> {followerCount} {followerCount === 1 ? 'follower' : 'followers'}
              </span>
              {own ? (
                <>
                  <Button
                    ref={edit}
                    leadingVisual={PencilIcon}
                    disabled={!ready}
                    onClick={() => {
                      setMessage('')
                      setEditing(true)
                    }}
                  >
                    Edit profile
                  </Button>
                  <LinkButton leadingVisual={BookIcon} href="/blogs">
                    Manage blogs
                  </LinkButton>
                </>
              ) : viewer ? (
                <FollowButton
                  author={author}
                  initial={follow.following}
                  size="medium"
                  onChange={status => setFollowerCount(status.followerCount)}
                />
              ) : (
                <LinkButton href={loginUrl({profile: author.id})}>Sign in to follow</LinkButton>
              )}
            </div>
          )}
          <p className={styles.hint} role="status">
            {message}
          </p>
        </section>
        <section aria-labelledby="activity">
          <div className={styles.activityHeading}>
            <h2 id="activity">{archive ? 'Older activity' : 'Recent activity'}</h2>
            <span>
              {articleCount} {articleCount === 1 ? 'article' : 'articles'} · {postCount}{' '}
              {postCount === 1 ? 'discussion' : 'discussions'} · {commentCount}{' '}
              {commentCount === 1 ? 'comment' : 'comments'}
            </span>
          </div>
          {archive && (
            <div className={styles.filters}>
              <a href={profileUrl(author)}>Recent activity</a>
            </div>
          )}
          {items.map(item => (
            <Contribution key={item.kind + item.id} item={item} />
          ))}
          {!items.length && <p className={styles.empty}>No activity yet.</p>}
          {next && (
            <div className={styles.more}>
              <LinkButton href={profileUrl(author, next)}>Older activity</LinkButton>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
