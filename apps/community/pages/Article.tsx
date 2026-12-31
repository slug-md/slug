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

function Contents({toc}: {toc: CommunityBody['toc']}) {
  return (
    <nav aria-label="Table of contents" class={styles.contents}>
      <span>
        <ListUnorderedIcon /> On this page
      </span>
      <ol>
        {toc.map(({id, text, depth}) => (
          <li data-depth={depth}>
            <a href={'#article-' + encodeURIComponent(id)}>{text}</a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export default function Article(props: Props) {
  const {
    data: {article, body, inline},
    path,
    following,
    session,
    now,
  } = props
  const {title, author, canonicalUrl, createdAt, threadUrl} = article
  const topics = new Set(article.topics)
  const translations = body.translations?.filter(item => item.canonicalUrl !== canonicalUrl)
  return (
    <RenderTime value={now}>
      <Metadata
        title={title}
        description={article.excerpt}
        canonical={canonicalUrl}
        article={{published: createdAt, modified: body.modifiedAt, author}}
      />
      <Header session={session} reader={path} />
      <main class={styles.reader}>
        <div class={styles.links}>
          <a class={community.back} href={feedUrl({kind: 'article'})}>
            <ArrowLeftIcon /> Articles
          </a>
          {threadUrl && (
            <a href="#comments">
              <CommentIcon /> Comments
            </a>
          )}
          {session.viewer && <BookmarkButton entry={article} />}
        </div>
        <div class={styles.layout}>
          <article>
            <header class={styles.byline}>
              <Author author={author} createdAt={createdAt} />
              <BylineFollow author={author} following={following} viewer={session.viewer} />
              <span>{body.readingTime} min read</span>
            </header>
            {body.toc.length > 0 && (
              <details class={styles.mobile}>
                <summary>On this page</summary>
                <Contents toc={body.toc} />
              </details>
            )}
            {/* Only the server-sanitized, immutable copy from the private bucket reaches this sink. */}
            {!/<h1[ >]/.test(body.html) && <h1>{title}</h1>}
            <div class={'markdown-body ' + styles.prose} lang={body.lang} innerHTML={body.html} />
            <footer class={styles.footer}>
              {body.tags.length > 0 && (
                <div aria-label="Tags" class={styles.tags} role="list">
                  {body.tags.map(tag => (
                    <span role="listitem">
                      {topics.has(tag.toLowerCase()) ? <Topic name={tag.toLowerCase()} /> : '#' + tag}
                    </span>
                  ))}
                </div>
              )}
              <a href={canonicalUrl} rel="ugc noreferrer">
                Originally published on {new URL(canonicalUrl).hostname} <ArrowUpRightIcon />
              </a>
              {!!translations?.length && (
                <nav aria-label="Other languages" class={styles.languages}>
                  Also available in
                  {translations.map(({lang, label, canonicalUrl}) => (
                    <a href={canonicalUrl} lang={lang} hreflang={lang} rel="ugc noreferrer">
                      {label}
                    </a>
                  ))}
                </nav>
              )}
            </footer>
          </article>
          {body.toc.length > 0 && (
            <aside class={styles.rail}>
              <Contents toc={body.toc} />
            </aside>
          )}
          {threadUrl && (
            <section id="comments" aria-label="Article discussion" class={styles.comments}>
              {inline ? (
                <ArticleThread threadUrl={threadUrl} returnPath={path} />
              ) : (
                <a href={threadUrl} rel="ugc noreferrer">
                  Read and join the conversation on {new URL(threadUrl).hostname} <ArrowUpRightIcon />
                </a>
              )}
            </section>
          )}
        </div>
      </main>
    </RenderTime>
  )
}
