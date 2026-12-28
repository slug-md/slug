import type {GetServerSidePropsContext} from 'next'
import {useState, type FormEvent} from 'react'
import {Button, TextInput} from '@primer/react'
import {ArrowLeftIcon, BookIcon, SyncIcon} from '@primer/octicons-react'
import {type BlogSource, request, type Session} from '../src/api'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {PageError} from '../src/PageError'
import {RenderTime, Timestamp, useHydrated} from '../src/shared'
import {profileUrl} from '../src/urls'
import {blogs} from '../worker/render'
import styles from '../src/Community.module.css'
import local from '../src/Blogs.module.css'

export async function getServerSideProps(ctx: GetServerSidePropsContext) {
  return blogs(ctx)
}

type Props = {session: Session; initial: BlogSource[]; now: number} | {error: string}
type Change = {action: 'connect'; repo: string} | {action: 'sync' | 'disconnect'; repoId: number}

export default function Blogs(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  const {session, initial, now} = props
  return (
    <RenderTime value={now}>
      <Metadata title="Manage blogs" noindex />
      <Header session={session} />
      {session.viewer && <BlogSettings viewer={session.viewer} demo={session.demo} initial={initial} />}
    </RenderTime>
  )
}

function BlogSettings({
  viewer,
  demo,
  initial,
}: {
  viewer: NonNullable<Session['viewer']>
  demo: boolean
  initial: BlogSource[]
}) {
  const ready = useHydrated()
  const [sources, setSources] = useState(initial)
  const [pending, setPending] = useState<Change | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [repo, setRepo] = useState('')
  const disabled = !ready || !!pending

  async function change(data: Change) {
    if (disabled) return
    setPending(data)
    setError('')
    setMessage('')
    try {
      const result = await request<{blogs: BlogSource[]; message: string}>('/api/blogs', data)
      setSources(result.blogs)
      setMessage(result.message)
      if (data.action === 'connect') setRepo('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(null)
    }
  }

  function connect(event: FormEvent) {
    event.preventDefault()
    void change({action: 'connect', repo: repo.trim()})
  }

  return (
    <main className={styles.page}>
      <a className={styles.back} href={profileUrl(viewer)}>
        <ArrowLeftIcon /> Back to profile
      </a>
      <h1 id="blogs-title">Manage blogs</h1>
      <p className={local.intro}>
        Share articles in the Community feed and on your profile. Readers follow links to your blog to read each post.
      </p>
      <form
        method="post"
        action="/api/blogs"
        aria-labelledby="blogs-title"
        className={local.connect}
        onSubmit={connect}
      >
        <label className={styles.label} htmlFor="repo">
          GitHub repository
        </label>
        <p id="repo-hint" className={local.hint}>
          {demo ? (
            <>
              Use <code>journal</code> to try a sample blog without connecting to GitHub.
            </>
          ) : (
            <>
              Install the Slug GitHub App on a public repository you own. Set <code>community: true</code> in{' '}
              <code>slug.yml</code> and publish to GitHub Pages.
            </>
          )}
        </p>
        <div className={local.row}>
          <div className={local.input}>
            <span className={local.owner}>{viewer.login} /</span>
            <TextInput
              block
              id="repo"
              name="repo"
              placeholder="Repository name"
              required
              maxLength={100}
              aria-describedby="repo-hint"
              autoCapitalize="none"
              spellCheck={false}
              autoCorrect="off"
              disabled={disabled}
              value={repo}
              onChange={event => setRepo(event.currentTarget.value)}
            />
          </div>
          <Button type="submit" variant="primary" disabled={disabled}>
            {pending?.action === 'connect' ? 'Connecting…' : 'Connect blog'}
          </Button>
        </div>
      </form>
      <div role="status" className={local.message}>
        {message}
      </div>
      {error && <p role="alert">{error}</p>}
      <h2 className={styles.count}>Connected blogs</h2>
      {!sources.length && <p className={local.hint}>No blogs connected yet.</p>}
      {sources.map(source => (
        <section key={source.repoId} aria-label={source.repo} className={styles.entry}>
          <div className={local.row}>
            <div>
              <h3 className={local.name}>
                <BookIcon />{' '}
                <a href={source.baseUrl} rel="noreferrer ugc">
                  {viewer.login}/{source.repo}
                </a>
              </h3>
              <p className={styles.hint}>
                {source.articles} {source.articles === 1 ? 'article' : 'articles'} · Synced{' '}
                <Timestamp time={source.syncedAt} />
              </p>
            </div>
            <div className={local.buttons}>
              <Button
                type="button"
                size="small"
                leadingVisual={SyncIcon}
                disabled={disabled}
                aria-label={'Sync now for ' + source.repo}
                onClick={() => void change({action: 'sync', repoId: source.repoId})}
              >
                {pending?.action === 'sync' && pending.repoId === source.repoId ? 'Syncing…' : 'Sync now'}
              </Button>
              <Button
                type="button"
                size="small"
                variant="danger"
                disabled={disabled}
                aria-label={'Disconnect ' + source.repo}
                onClick={() => {
                  if (
                    window.confirm(
                      'Disconnect ' +
                        source.repo +
                        ' and remove its articles from Community? Your blog and its comments will stay online.',
                    )
                  )
                    void change({action: 'disconnect', repoId: source.repoId})
                }}
              >
                Disconnect
              </Button>
            </div>
          </div>
        </section>
      ))}
      {!!sources.length && (
        <p className={local.note}>
          {!demo && 'Community checks for changes automatically. '}Use Sync now after publishing to update your articles
          immediately.
        </p>
      )}
    </main>
  )
}
