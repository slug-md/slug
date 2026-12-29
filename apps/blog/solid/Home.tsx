import type {SiteRecord, ShowcaseRecord} from '../src/build/types'
import type {Content} from './data'
import type {Store} from './navigation'
import {OverviewArchive} from './OverviewArchive'
import {Icon} from './Icon'
import {useLanguage} from './Language'
import styles from '../src/components/RepoShowcase.module.css'
import profile from '../src/components/ProfileReadme.module.css'
import home from './Home.module.css'

interface HomeProps {
  site: SiteRecord
  content: Extract<Content, {kind: 'home'}>
  readActivity: Store['readActivity']
}

export function Home({site, content, readActivity}: HomeProps) {
  const {readme} = content
  return (
    <div data-route="home">
      {readme && (
        <article
          class={profile.root}
          lang={site.lang}
          data-profile-readme="true"
          data-profile-readme-repo={readme.owner + '/' + readme.repo}
        >
          <header class={profile.header}>
            <a class={profile.breadcrumb} href={readme.url} rel="noopener noreferrer" target="_blank">
              <span>{readme.owner}</span>
              <span class={profile.separator}>/</span>
              <span class={profile.filename}>{readme.filename}</span>
            </a>
          </header>
          <div class="markdown-body" innerHTML={readme.html} />
        </article>
      )}
      <RepoShowcase showcase={content.showcase} />
      <OverviewArchive
        articles={content.posts}
        readActivity={readActivity}
        summary={content.activity}
        pagination={content.pagination}
        initialTodayLocalDate={content.today}
        timezone={site.timezone}
      />
    </div>
  )
}
interface RepoShowcaseProps {
  showcase: ShowcaseRecord
}

export function RepoShowcase({showcase}: RepoShowcaseProps) {
  const ui = useLanguage()
  if (showcase.mode === 'empty' || showcase.items.length === 0) {
    return null
  }

  const heading = () => (showcase.mode === 'pinned' ? ui.messages.showcase.pinned : ui.messages.showcase.popular)

  return (
    <section aria-labelledby="showcase-heading" class={styles.root} data-showcase-mode={showcase.mode}>
      <h2 class={styles.heading} id="showcase-heading">
        {heading()}
      </h2>

      <ol class={styles.grid}>
        {showcase.items.map(repo => (
          <li class={styles.card}>
            <div class={styles.cardHeader}>
              <span aria-hidden="true" class={styles.repoIcon}>
                <Icon name="repo" />
              </span>
              <a class={styles.repoName} href={repo.url} rel="noopener noreferrer" target="_blank">
                {repo.name}
              </a>
              <span class={styles.visibilityLabel + ' ' + home.label}>{ui.messages.showcase.publicLabel}</span>
            </div>

            {repo.parent && (
              <p class={styles.forkLine}>
                {ui.messages.showcase.forkedFrom}{' '}
                <a href={repo.parent.url} rel="noopener noreferrer" target="_blank">
                  {repo.parent.nameWithOwner}
                </a>
              </p>
            )}

            {repo.description && (
              <p class={styles.description} lang={ui.siteLang}>
                {repo.description}
              </p>
            )}

            <div class={styles.meta}>
              {repo.primaryLanguage && (
                <span class={styles.metaItem}>
                  <span
                    aria-hidden="true"
                    class={styles.langDot}
                    style={{'background-color': repo.primaryLanguage.color ?? 'var(--fgColor-muted)'}}
                  />
                  <span>{repo.primaryLanguage.name}</span>
                </span>
              )}

              {repo.stargazerCount > 0 && (
                <a
                  aria-label={ui.messages.controls.stars(repo.stargazerCount, repo.name)}
                  class={styles.metaLink}
                  href={`${repo.url}/stargazers`}

                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <Icon name="star" />
                  <span>{repo.stargazerCount}</span>
                </a>
              )}

              {repo.forkCount > 0 && (
                <a
                  aria-label={ui.messages.controls.forks(repo.forkCount, repo.name)}
                  class={styles.metaLink}
                  href={`${repo.url}/forks`}

                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <Icon name="repo-forked" />
                  <span>{repo.forkCount}</span>
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
