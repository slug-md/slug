import {TreePage} from '../../src/components/TreePage'
import {HomeContent} from '../../src/components/HomeContent'
import {Listing} from '../../src/components/Listing'
import {ProjectLinks} from '../../src/components/ListingFrame'
import type {ArticleRecord, PageRecord} from '../../src/build/types'
import type {Metadata} from 'next'
import {notFound} from 'next/navigation'
import {encodePathSegment} from '@slug/contract'
import {CommentEmbed} from '../../src/components/CommentEmbed'
import {ArticlePanel} from '../../src/components/ArticlePanel'
import {BlogShellBody} from '../../src/components/BlogShell'
import {MobilePostToc, PostToc} from '../../src/components/PostToc'
import {LicenseFooter, ProfileRail} from '../../src/components/ProfileRail'
import {contentRouteKey} from '../../src/lib/href'
import {getMessages} from '../../src/lib/i18n'
import {contentRoutes, getPublication} from '../../src/lib/publication'

export const dynamic = 'force-static'
export const dynamicParams = false

interface PageProps {
  params: Promise<{route?: string[]}>
}

export function generateStaticParams() {
  return Array.from(contentRoutes().values(), ({route}) => ({route}))
}

function dated(article: PageRecord): article is ArticleRecord {
  return 'publishedAt' in article
}

function lookup(route: string[] = []) {
  const key = contentRouteKey(route)
  return key === undefined ? undefined : contentRoutes().get(key)
}

export async function generateMetadata({params}: PageProps): Promise<Metadata> {
  const entry = lookup((await params).route)
  const publication = getPublication()
  if (!entry) return {title: getMessages(publication.site.lang).notFound.title}
  if ('home' in entry) {
    const {site} = publication
    const title = site.title || site.profile.name || site.profile.login
    return {title: {absolute: title}, description: site.profile.bio || title}
  }
  if ('section' in entry && !entry.index) {
    const canonical = publication.site.baseUrl + '/' + encodePathSegment(entry.section.name) + '/'
    return {
      title: entry.section.title,
      description: entry.section.title,
      alternates: {canonical},
      openGraph: {
        type: 'website',
        title: entry.section.title,
        description: entry.section.title,
        url: canonical,
      },
      twitter: {
        card: 'summary',
        title: entry.section.title,
        description: entry.section.title,
      },
    }
  }
  const article: PageRecord = 'section' in entry ? entry.index! : entry.article
  return {
    title: article.title,
    description: article.description,
    keywords: article.tags.length > 0 ? article.tags : undefined,
    authors: article.author ? [{name: article.author}] : undefined,
    alternates: {
      canonical: article.canonicalUrl,
      languages: article.translations
        ? Object.fromEntries(article.translations.map(version => [version.lang, version.canonicalUrl]))
        : undefined,
    },
    openGraph: {
      type: dated(article) ? 'article' : 'website',
      title: article.title,
      description: article.description,
      url: article.canonicalUrl,
      ...(dated(article) ? {publishedTime: article.publishedAt, modifiedTime: article.modifiedAt} : {}),
    },
    twitter: {
      card: 'summary',
      title: article.title,
      description: article.description,
    },
  }
}

export default async function PublicationPage({params}: PageProps) {
  const {route} = await params
  const publication = getPublication()
  const entry = lookup(route)
  if (!entry) notFound()
  const siteLang = publication.site.lang
  const profileRail = <ProfileRail license={publication.site.license} profile={publication.site.profile} />
  if ('home' in entry)
    return (
      <BlogShellBody rail={profileRail}>
        <HomeContent publication={publication} />
      </BlogShellBody>
    )
  const page: PageRecord | undefined = 'section' in entry ? entry.index : entry.article
  if (page?.tree) return <TreePage page={page} publication={publication} />
  if ('section' in entry || ('projects' in entry.article && entry.article.projects)) {
    const intro: PageRecord | undefined = 'section' in entry ? entry.index : entry.article
    const title = intro?.title ?? ('section' in entry ? entry.section.title : getMessages(siteLang).nav.projects)
    return (
      <BlogShellBody rail={profileRail}>
        {'section' in entry && entry.section.kind === 'posts' ? (
          <Listing
            kind="posts"
            titleKey={entry.section.titleKey}
            basePath={publication.site.encodedBasePath}
            intro={intro}
            lang={siteLang}
            title={title}
            items={publication.articles.filter(a => a.section === entry.section.name)}
          />
        ) : (
          <Listing
            kind="projects"
            titleKey={'section' in entry ? entry.section.titleKey : undefined}
            intro={intro}
            lang={siteLang}
            title={title}
            items={intro?.projects ?? []}
          />
        )}
      </BlogShellBody>
    )
  }
  const article: PageRecord = entry.article
  const discussion = article.sharedDiscussion ?? article
  const toc = article.toc ?? []
  const contentLang = article.lang ?? siteLang
  const rail =
    toc.length > 0 ? (
      <PostToc entries={toc} contentLang={contentLang} footer={<LicenseFooter license={publication.site.license} />} />
    ) : (
      profileRail
    )

  return (
    <BlogShellBody rail={rail}>
      <div data-route={dated(article) ? 'post-detail' : article.project ? 'project' : 'page'}>
        <MobilePostToc entries={toc} contentLang={contentLang} />
        {article.project && <ProjectLinks project={article.project} />}
        <ArticlePanel
          dataAttributes={{
            'data-article-stem': article.stem,
            'data-canonical-url': article.canonicalUrl,
            'data-discussion-title': discussion.discussionTitle,
            ...(dated(article) ? {'data-published-local': article.publishedLocalDate} : {}),
          }}
          html={article.html}
          lang={contentLang}
          translations={article.translations}
        />

        {article.comments && publication.site.commentsOrigin && (
          <CommentEmbed
            origin={publication.site.commentsOrigin}
            owner={publication.site.owner}
            repo={publication.site.repo}
            article={discussion.canonicalUrl}
            category={publication.site.discussionCategory}
            title={discussion.title}
            description={discussion.description}
            inputPosition={publication.site.commentsInputPosition}
            defaultCommentOrder={publication.site.commentsDefaultOrder}
          />
        )}
      </div>
    </BlogShellBody>
  )
}
