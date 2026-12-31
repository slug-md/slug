import {createMemo, Show} from 'solid-js'
import type {JSX} from '@solidjs/web'
import type {ArticleRecord, ArticleTranslation, PageRecord, SiteRecord} from '../src/build/types'
import {siteHref} from '../src/lib/href'
import panel from '../src/components/ArticlePanel.module.css'
import shell from '../src/components/BlogShell.module.css'
import {CommentEmbed} from './CommentEmbed'
import {useLanguage} from './Language'
import {ProjectLinks} from './Listing'
import {MarkdownBody} from './MarkdownBody'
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
  const languages = createMemo(() =>
    props.translations?.map(version => ({
      ...version,
      href: siteHref(props.basePath, version.href),
      current: version.lang === props.lang ? ('page' as const) : undefined,
    })),
  )
  return (
    <article class={panel.root} lang={props.lang} {...props.dataAttributes}>
      <Show when={languages()}>
        {items => (
          <div class={panel.languages} lang={ui.lang}>
            <Tabs label={ui.messages.controls.articleLanguage} items={items()} />
          </div>
        )}
      </Show>
      <MarkdownBody class={panel.body} html={props.html} />
    </article>
  )
}

export function Article(props: {article: PageRecord | ArticleRecord; site: SiteRecord}) {
  const discussion = () => props.article.sharedDiscussion ?? props.article
  const toc = () => props.article.toc ?? []
  const contentLang = () => props.article.lang ?? props.site.lang
  const project = () => 'project' in props.article && props.article.project

  return (
    <BlogShellBody
      rail={
        toc().length ? (
          <PostToc
            entries={toc()}
            contentLang={contentLang()}
            footer={<LicenseFooter license={props.site.license} />}
          />
        ) : (
          <ProfileRail profile={props.site.profile} license={props.site.license} />
        )
      }
    >
      <div data-route={'publishedAt' in props.article ? 'post-detail' : project() ? 'project' : 'page'}>
        <MobilePostToc entries={toc()} contentLang={contentLang()} />
        <Show when={project()}>{item => <ProjectLinks project={item()} />}</Show>
        <ArticlePanel
          dataAttributes={{
            'data-article-stem': props.article.stem,
            'data-canonical-url': props.article.canonicalUrl,
            'data-discussion-title': discussion().discussionTitle,
            ...('publishedAt' in props.article ? {'data-published-local': props.article.publishedLocalDate} : {}),
          }}
          html={props.article.html}
          lang={contentLang()}
          basePath={props.site.encodedBasePath}
          translations={props.article.translations}
        />
        {props.article.comments && props.site.commentsOrigin && (
          <CommentEmbed
            origin={props.site.commentsOrigin}
            owner={props.site.owner}
            repo={props.site.repo}
            article={discussion().canonicalUrl}
            category={props.site.discussionCategory}
            title={discussion().title}
            description={discussion().description}
            inputPosition={props.site.commentsInputPosition}
            defaultCommentOrder={props.site.commentsDefaultOrder}
          />
        )}
      </div>
    </BlogShellBody>
  )
}
