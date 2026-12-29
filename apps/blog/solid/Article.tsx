import type {JSX} from '@solidjs/web'
import type {ArticleRecord, ArticleTranslation, PageRecord, SiteRecord} from '../src/build/types'
import {siteHref} from '../src/lib/href'
import panel from '../src/components/ArticlePanel.module.css'
import shell from '../src/components/BlogShell.module.css'
import {CommentEmbed} from './CommentEmbed'
import {useLanguage} from './Language'
import {ProjectLinks} from './Listing'
import {MobilePostToc, PostToc} from './PostToc'
import {LicenseFooter, ProfileRail} from './ProfileRail'
import {Tabs} from './Shell'

export function BlogShellBody(props: {rail: JSX.Element; children: JSX.Element}) {
  return (
    <>
      <div class={shell.rail}>{props.rail}</div>
      <main class={shell.main} id="main-content" tabindex="-1">
        {props.children}
      </main>
    </>
  )
}

export function ArticlePanel(props: {
  html: string
  lang: string
  basePath: string
  translations?: ArticleTranslation[]
  dataAttributes?: Record<string, string>
}) {
  const ui = useLanguage()
  const languages = props.translations?.map(version => ({
    ...version,
    href: siteHref(props.basePath, version.href),
    current: version.lang === props.lang ? ('page' as const) : undefined,
  }))
  return (
    <article class={panel.root} lang={props.lang} {...props.dataAttributes}>
      {languages && (
        <div class={panel.languages} lang={ui.lang}>
          <Tabs label={ui.messages.controls.articleLanguage} items={languages} />
        </div>
      )}
      <div class={`markdown-body ${panel.body}`} innerHTML={props.html} />
    </article>
  )
}

export function Article({article, site}: {article: PageRecord | ArticleRecord; site: SiteRecord}) {
  const discussion = article.sharedDiscussion ?? article
  const toc = article.toc ?? []
  const contentLang = article.lang ?? site.lang
  const project = 'project' in article && article.project
  const dated = 'publishedAt' in article

  return (
    <BlogShellBody
      rail={
        toc.length ? (
          <PostToc entries={toc} contentLang={contentLang} footer={<LicenseFooter license={site.license} />} />
        ) : (
          <ProfileRail profile={site.profile} license={site.license} />
        )
      }
    >
      <div data-route={dated ? 'post-detail' : project ? 'project' : 'page'}>
        <MobilePostToc entries={toc} contentLang={contentLang} />
        {project && <ProjectLinks project={project} />}
        <ArticlePanel
          dataAttributes={{
            'data-article-stem': article.stem,
            'data-canonical-url': article.canonicalUrl,
            'data-discussion-title': discussion.discussionTitle,
            ...(dated ? {'data-published-local': article.publishedLocalDate} : {}),
          }}
          html={article.html}
          lang={contentLang}
          basePath={site.encodedBasePath}
          translations={article.translations}
        />
        {article.comments && site.commentsOrigin && (
          <CommentEmbed
            origin={site.commentsOrigin}
            owner={site.owner}
            repo={site.repo}
            article={discussion.canonicalUrl}
            category={site.discussionCategory}
            title={discussion.title}
            description={discussion.description}
            inputPosition={site.commentsInputPosition}
            defaultCommentOrder={site.commentsDefaultOrder}
          />
        )}
      </div>
    </BlogShellBody>
  )
}
