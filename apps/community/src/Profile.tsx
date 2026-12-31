import {createSignal, onSettled, Show} from 'solid-js'
import {BookIcon, CommentDiscussionIcon, CommentIcon, LinkIcon, PencilIcon, PeopleIcon} from './controls/Icons'
import {Button, LinkButton, TextInput, Textarea} from './controls/Fields'
import {loginUrl, request} from './api'
import type {Activity, FollowStatus, Profile, Viewer} from './model'
import {FollowButton} from './FollowButton'
import {commentUrl, postUrl, profileUrl} from './urls'
import {ArticlePreview, Avatar, Back, Timestamp, useHydrated, usePageActive} from './shared'
import {Metadata} from './Metadata'
import styles from './Community.module.css'

type Details = Pick<Profile, 'bio' | 'website' | 'useGitHub'>

function ProfileForm(props: {details: Details; onClose: (saved?: Details) => void}) {
  const pageActive = usePageActive()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  let bio!: HTMLTextAreaElement
  onSettled(() => bio.focus())

  function save(event: SubmitEvent & {currentTarget: HTMLFormElement}) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    void persist({bio: fields.get('bio'), website: fields.get('website')})
  }

  async function persist(data: object) {
    if (busy()) return
    setBusy(true)
    setError('')
    try {
      const result = await request<Details>('/api/profile', data)
      if (pageActive()) props.onClose(result)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <form aria-label="Edit profile" method="post" action="/api/profile" onSubmit={save} class={styles.composer}>
      <div>
        <label class={styles.label} for="bio">
          Bio
        </label>
        <Textarea
          ref={element => (bio = element)}
          block
          rows={4}
          maxlength={280}
          id="bio"
          name="bio"
          defaultValue={props.details.bio}
          disabled={busy()}
          aria-describedby="bio-hint"
        />
        <p id="bio-hint" class={styles.hint}>
          Your profile is public. Use up to 280 characters.
        </p>
      </div>
      <div>
        <label class={styles.label} for="website">
          Website
        </label>
        <TextInput
          block
          type="url"
          autocomplete="url"
          id="website"
          name="website"
          defaultValue={props.details.website ?? ''}
          maxlength={2048}
          placeholder="https://example.com"
          disabled={busy()}
          aria-describedby="website-hint"
        />
        <p id="website-hint" class={styles.hint}>
          Use an HTTPS link or leave this blank.
        </p>
      </div>
      {props.details.useGitHub ? (
        <p class={styles.hint}>Saving replaces your GitHub bio and website in Community only.</p>
      ) : (
        <Button type="button" variant="invisible" disabled={busy()} onClick={() => void persist({useGitHub: true})}>
          Restore GitHub defaults
        </Button>
      )}
      {error() && <p role="alert">{error()}</p>}
      <div class={styles.submit}>
        <Button type="button" disabled={busy()} onClick={() => props.onClose()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy()}>
          {busy() ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </form>
  )
}

function contribution(item: Activity) {
  if (item.kind === 'article') return <ArticlePreview item={item} />
  const post = postUrl(item.postId, item.title)
  const comment = item.kind === 'comment'
  return (
    <article class={styles.entry}>
      <div class={styles.stat}>
        {comment ? <CommentIcon /> : <CommentDiscussionIcon />}
        {comment ? 'Commented' : 'Started a discussion'} <span aria-hidden="true">·</span>{' '}
        <Timestamp time={item.createdAt} />
      </div>
      <h3 class={styles.title}>
        <a href={comment ? commentUrl(post, item.id) : post}>{item.title}</a>
      </h3>
      <p class={styles.excerpt}>{item.excerpt}</p>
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

export function ProfilePage(props: ProfileProps) {
  const author = () => props.initial.author
  const own = () => props.viewer?.id === author().id
  const [followerCount, setFollowerCount] = createSignal(() => props.follow.followerCount)
  const ready = useHydrated()
  const [details, setDetails] = createSignal<Details>(() => props.initial)
  const [editing, setEditing] = createSignal(false)
  const [message, setMessage] = createSignal('')
  let edit!: HTMLButtonElement
  const handle = '@' + props.initial.author.login
  const noindex = !props.initial.articleCount && !props.initial.postCount && !props.initial.commentCount
  const description = () => details().bio || 'Articles, discussions and comments by ' + handle + ' on Slug Community.'
  function close(saved?: Details) {
    if (saved) {
      setDetails(saved)
      setMessage(saved.useGitHub ? 'GitHub defaults restored.' : 'Profile saved.')
    }
    setEditing(false)
    onSettled(() => edit.focus())
  }
  return (
    <main class={styles.profile}>
      <Metadata title={handle} description={description()} canonical={props.canonical} noindex={noindex} />
      <Back />
      <div class={styles.profileLayout}>
        <section aria-labelledby="profile-name">
          <div class={styles.profileName}>
            <Avatar id={author().id} src={props.initial.avatarUrl} />
            <div>
              <h1 id="profile-name">{props.initial.name ?? handle}</h1>
              {props.initial.name && <p class={styles.handle}>{handle}</p>}
            </div>
          </div>
          {editing() ? (
            <ProfileForm details={details()} onClose={close} />
          ) : (
            <div class={styles.details}>
              {details().bio && <p>{details().bio}</p>}
              <Show when={details().website}>
                {website => (
                  <a href={website()} rel="ugc noreferrer">
                    <LinkIcon />
                    {website()}
                  </a>
                )}
              </Show>
              <span class={styles.stat}>
                <PeopleIcon /> {followerCount()} {followerCount() === 1 ? 'follower' : 'followers'}
              </span>
              {own() ? (
                <>
                  <Button
                    ref={element => (edit = element)}
                    leadingVisual={PencilIcon}
                    disabled={!ready()}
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
              ) : props.viewer ? (
                <FollowButton
                  author={author()}
                  initial={props.follow.following}
                  size="medium"
                  onChange={status => setFollowerCount(status.followerCount)}
                />
              ) : (
                <LinkButton href={loginUrl({profile: author().id})}>Sign in to follow</LinkButton>
              )}
            </div>
          )}
          <p class={styles.hint} role="status">
            {message()}
          </p>
        </section>
        <section aria-labelledby="activity">
          <div class={styles.activityHeading}>
            <h2 id="activity">{props.archive ? 'Older activity' : 'Recent activity'}</h2>
            <span>
              {props.initial.articleCount} {props.initial.articleCount === 1 ? 'article' : 'articles'} ·{' '}
              {props.initial.postCount} {props.initial.postCount === 1 ? 'discussion' : 'discussions'} ·{' '}
              {props.initial.commentCount} {props.initial.commentCount === 1 ? 'comment' : 'comments'}
            </span>
          </div>
          {props.archive && (
            <div class={styles.filters}>
              <a href={profileUrl(author())}>Recent activity</a>
            </div>
          )}
          {props.initial.items.map(contribution)}
          {!props.initial.items.length && <p class={styles.empty}>No activity yet.</p>}
          {props.initial.next && (
            <div class={styles.more}>
              <LinkButton href={profileUrl(author(), props.initial.next)}>Older activity</LinkButton>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
