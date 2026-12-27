import type {PublicationModel} from '../build/types'
import {formatSiteLocalDate} from '../build/dates'
import {OverviewArchive, type TimelineEntry} from './OverviewArchive'
import {ProfileReadme} from './ProfileReadme'
import {RepoShowcase} from './RepoShowcase'

export function HomeContent({publication}: {publication: PublicationModel}) {
  const summaries: TimelineEntry[] = publication.articles.map(article => ({
    lang: article.lang,
    section: article.section,
    stem: article.stem,
    encodedPath: article.encodedPath,
    title: article.title,
    description: article.translationOf ? undefined : article.description,
    translationLabel: article.translationOf
      ? article.translations?.find(version => version.canonicalUrl === article.canonicalUrl)?.label
      : undefined,
    publishedAt: article.publishedAt,
    publishedLocalDate: article.publishedLocalDate,
  }))

  const initialTodayLocalDate = formatSiteLocalDate(publication.commitInstant, publication.site.timezone)

  return (
    <div data-route="home">
      <ProfileReadme lang={publication.site.lang} readme={publication.profileReadme} />
      <RepoShowcase showcase={publication.showcase} />
      <OverviewArchive
        articles={summaries}
        initialTodayLocalDate={initialTodayLocalDate}
        timezone={publication.site.timezone}
      />
    </div>
  )
}
