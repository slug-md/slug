import {createMemo, For, Show} from 'solid-js'
import {ArrowLeftIcon, ArrowUpRightIcon, CommentIcon, ListUnorderedIcon} from '../src/controls/Icons'
import type {CommunityBody} from '@slug/contract'
import type {Session} from '../src/api'
import {ArticleThread} from '../src/ArticleThread'
import {BylineFollow} from '../src/FollowButton'
import {BookmarkButton} from '../src/BookmarkButton'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {feedUrl} from '../src/urls'
import {Author, RenderTime, Topic} from '../src/shared'
import type {Reading} from '../worker/reader'
import styles from '../src/Reader.module.css'
import community from '../src/Community.module.css'

type Props = {session: Session; data: Reading; following: boolean | null; now: number; path: string}

function Contents(props: {toc: CommunityBody['toc']}) {
  return (
    <nav aria-label="Table of contents" class={styles.contents}>
      <span>
        <ListUnorderedIcon /> On this page
      </span>
      <ol>
        <For each={props.toc}>
          {({id, text, depth}) => (
            <li data-depth={depth}>
              <a href={'#article-' + encodeURIComponent(id)}>{text}</a>
            </li>
          )}
        </For>
      </ol>
    </nav>
  )
}

export default function Article(props: Props) {
  const article = () => props.data.article
  const body = () => props.data.body
  const topics = createMemo(() => new Set(article().topics))
  const translations = createMemo(() =>
    body().translations?.filter(item => item.canonicalUrl !== article().canonicalUrl),
  )
  return (
    <RenderTime value={props.now}>
      <Metadata
        title={article().title}
        description={article().excerpt}
        canonical={article().canonicalUrl}
        article={{published: article().createdAt, modified: body().modifiedAt, author: article().author}}
      />
      <Header session={props.session} reader={props.path} />
      <main class={styles.reader}>
        <div class={styles.links}>
          <a class={community.back} href={feedUrl({kind: 'article'})}>
            <ArrowLeftIcon /> Articles
          </a>
          {article().threadUrl && (
            <a href="#comments">
              <CommentIcon /> Comments
            </a>
          )}
          {props.session.viewer && <BookmarkButton entry={article()} />}
        </div>
        <div class={styles.layout}>
          <article>
            <header class={styles.byline}>
              <Author author={article().author} createdAt={article().createdAt} />
              <BylineFollow author={article().author} following={props.following} viewer={props.session.viewer} />
              <span>{body().readingTime} min read</span>
            </header>
            {body().toc.length > 0 && (
              <details class={styles.mobile}>
                <summary>On this page</summary>
                <Contents toc={body().toc} />
              </details>
            )}
            {!/<h1[ >]/.test(body().html) && <h1>{article().title}</h1>}
            {/* oxlint-disable-next-line solid/no-innerhtml -- The Worker sanitizes the immutable article before storage. */}
            <div class={'markdown-body ' + styles.prose} lang={body().lang} innerHTML={body().html} />
            <footer class={styles.footer}>
              {body().tags.length > 0 && (
                <div aria-label="Tags" class={styles.tags} role="list">
                  <For each={body().tags}>
                    {tag => (
                      <span role="listitem">
                        {topics().has(tag.toLowerCase()) ? <Topic name={tag.toLowerCase()} /> : '#' + tag}
                      </span>
                    )}
                  </For>
                </div>
              )}
              <a href={article().canonicalUrl} rel="ugc noreferrer">
                Originally published on {new URL(article().canonicalUrl).hostname} <ArrowUpRightIcon />
              </a>
              {!!translations()?.length && (
                <nav aria-label="Other languages" class={styles.languages}>
                  Also available in
                  <For each={translations()}>
                    {({lang, label, canonicalUrl}) => (
                      <a href={canonicalUrl} lang={lang} hreflang={lang} rel="ugc noreferrer">
                        {label}
                      </a>
                    )}
                  </For>
                </nav>
              )}
            </footer>
          </article>
          {body().toc.length > 0 && (
            <aside class={styles.rail}>
              <Contents toc={body().toc} />
            </aside>
          )}
          <Show keyed when={article().threadUrl}>
            {threadUrl => (
              <section id="comments" aria-label="Article discussion" class={styles.comments}>
                {props.data.inline ? (
                  <ArticleThread threadUrl={threadUrl} returnPath={props.path} />
                ) : (
                  <a href={threadUrl} rel="ugc noreferrer">
                    Read and join the conversation on {new URL(threadUrl).hostname} <ArrowUpRightIcon />
                  </a>
                )}
              </section>
            )}
          </Show>
        </div>
      </main>
    </RenderTime>
  )
}
