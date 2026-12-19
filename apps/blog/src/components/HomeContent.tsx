import type {ArticleSummary, PublicationModel} from '../build/types'
import {formatSiteLocalDate} from '../build/dates'
import {OverviewArchive} from './OverviewArchive'
import {ProfileReadme} from './ProfileReadme'
import {RepoShowcase} from './RepoShowcase'

export function HomeContent({publication}: {publication: PublicationModel}) {
  const summaries: ArticleSummary[] = publication.articles.map(article => ({
    sourcePath: article.sourcePath,
    filename: article.filename,
    section: article.section,
    stem: article.stem,
    encodedPath: article.encodedPath,
    decodedPath: article.decodedPath,
    canonicalUrl: article.canonicalUrl,
    discussionTitle: article.discussionTitle,
    title: article.title,
    description: article.description,
    publishedAt: article.publishedAt,
    publishedLocalDate: article.publishedLocalDate,
    publishedProvenance: article.publishedProvenance,
    modifiedAt: article.modifiedAt,
    modifiedLocalDate: article.modifiedLocalDate,
    modifiedProvenance: article.modifiedProvenance,
    author: article.author,
    tags: article.tags,
    readingTime: article.readingTime,
  }))

  const initialTodayLocalDate = formatSiteLocalDate(publication.commitInstant, publication.site.timezone)

  return (
    <div data-route="home">
      <ProfileReadme readme={publication.profileReadme} />
      <RepoShowcase lang={publication.site.lang} showcase={publication.showcase} />
      <OverviewArchive
        articles={summaries}
        initialTodayLocalDate={initialTodayLocalDate}
        lang={publication.site.lang}
        timezone={publication.site.timezone}
      />
    </div>
  )
}
