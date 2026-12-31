import {createSignal, For} from 'solid-js'
import {Button, TextInput} from '../src/controls/Fields'
import {ArrowLeftIcon, BookIcon, SyncIcon} from '../src/controls/Icons'
import {type BlogSource, request, type Session} from '../src/api'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {RenderTime, Timestamp, useHydrated} from '../src/shared'
import {profileUrl} from '../src/urls'
import styles from '../src/Community.module.css'
import local from '../src/Blogs.module.css'

type Props = {session: Session; initial: BlogSource[]; now: number}
type Change = {action: 'connect'; repo: string} | {action: 'sync' | 'disconnect'; repoId: number}

export default function Blogs(props: Props) {
  return (
    <RenderTime value={props.now}>
      <Metadata title="Manage blogs" noindex />
      <Header session={props.session} />
      {props.session.viewer && (
        <BlogSettings viewer={props.session.viewer} demo={props.session.demo} initial={props.initial} />
      )}
    </RenderTime>
  )
}

function BlogSettings(props: {viewer: NonNullable<Session['viewer']>; demo: boolean; initial: BlogSource[]}) {
  const ready = useHydrated()
  const [sources, setSources] = createSignal(() => props.initial)
  const [pending, setPending] = createSignal<Change | null>(null)
  const [message, setMessage] = createSignal('')
  const [error, setError] = createSignal('')
  const [repo, setRepo] = createSignal('')
  const disabled = () => !ready() || !!pending()
  function syncing(repoId: number) {
    const operation = pending()
    return operation?.action === 'sync' && operation.repoId === repoId
  }

  async function change(data: Change) {
    if (disabled()) return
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

  function connect(event: SubmitEvent) {
    event.preventDefault()
    void change({action: 'connect', repo: repo().trim()})
  }

  return (
    <main class={styles.page}>
      <a class={styles.back} href={profileUrl(props.viewer)}>
        <ArrowLeftIcon /> Back to profile
      </a>
      <h1 id="blogs-title">Manage blogs</h1>
      <p class={local.intro}>
        Share full articles in the Community feed and on your profile. Your blog stays the original publication.
      </p>
      <form method="post" action="/api/blogs" aria-labelledby="blogs-title" class={local.connect} onSubmit={connect}>
        <label class={styles.label} for="repo">
          GitHub repository
        </label>
        <p id="repo-hint" class={local.hint}>
          {props.demo ? (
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
        <div class={local.row}>
          <div class={local.input}>
            <span class={local.owner}>{props.viewer.login} /</span>
            <TextInput
              block
              id="repo"
              name="repo"
              placeholder="Repository name"
              required
              maxlength={100}
              aria-describedby="repo-hint"
              autocapitalize="none"
              spellcheck="false"
              autocorrect="off"
              disabled={disabled()}
              value={repo()}
              onInput={event => setRepo(event.currentTarget.value)}
            />
          </div>
          <Button type="submit" variant="primary" disabled={disabled()}>
            {pending()?.action === 'connect' ? 'Connecting…' : 'Connect blog'}
          </Button>
        </div>
      </form>
      <div role="status" class={local.message}>
        {message()}
      </div>
      {error() && <p role="alert">{error()}</p>}
      <h2 class={styles.count}>Connected blogs</h2>
      {!sources().length && <p class={local.hint}>No blogs connected yet.</p>}
      <For each={sources()} keyed={source => source.repoId}>
        {source => (
          <section aria-label={source().repo} class={styles.entry}>
            <div class={local.row}>
              <div>
                <h3 class={local.name}>
                  <BookIcon />{' '}
                  <a href={source().baseUrl} rel="noreferrer ugc">
                    {props.viewer.login}/{source().repo}
                  </a>
                </h3>
                <p class={styles.hint}>
                  {source().articles} {source().articles === 1 ? 'article' : 'articles'} · Synced{' '}
                  <Timestamp time={source().syncedAt} />
                </p>
              </div>
              <div class={local.buttons}>
                <Button
                  type="button"
                  size="small"
                  leadingVisual={SyncIcon}
                  disabled={disabled()}
                  aria-label={'Sync now for ' + source().repo}
                  onClick={() => void change({action: 'sync', repoId: source().repoId})}
                >
                  {syncing(source().repoId) ? 'Syncing…' : 'Sync now'}
                </Button>
                <Button
                  type="button"
                  size="small"
                  variant="danger"
                  disabled={disabled()}
                  aria-label={'Disconnect ' + source().repo}
                  onClick={() => {
                    if (
                      window.confirm(
                        'Disconnect ' +
                          source().repo +
                          ' and remove its articles from Community? Your blog and its comments will stay online.',
                      )
                    )
                      void change({action: 'disconnect', repoId: source().repoId})
                  }}
                >
                  Disconnect
                </Button>
              </div>
            </div>
          </section>
        )}
      </For>
      {!!sources().length && (
        <p class={local.note}>
          {!props.demo && 'Community checks for changes automatically. '}Use Sync now after publishing to update your
          articles immediately.
        </p>
      )}
    </main>
  )
}
