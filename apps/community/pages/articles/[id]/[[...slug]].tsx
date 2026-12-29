import type {GetServerSidePropsContext} from 'next'
import {ArrowLeftIcon, ArrowUpRightIcon, CommentIcon, ListUnorderedIcon} from '@primer/octicons-react'
import type {CommunityBody} from '@slug/contract'
import type {Session} from '../../../src/api'
import {ArticleThread} from '../../../src/ArticleThread'
import {BylineFollow} from '../../../src/FollowButton'
import {BookmarkButton} from '../../../src/BookmarkButton'
import {Header} from '../../../src/Header'
import {Metadata} from '../../../src/Metadata'
import {PageError} from '../../../src/PageError'
import {feedUrl} from '../../../src/urls'
import {Author, RenderTime, Topic} from '../../../src/shared'
import type {Reading} from '../../../worker/reader'
import {reading} from '../../../worker/render'
import styles from '../../../src/Reader.module.css'
import community from '../../../src/Community.module.css'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return reading(context)
}

type Props = {session: Session; data: Reading; following: boolean | null; now: number; path: string} | {error: string}

function Contents({toc}: {toc: CommunityBody['toc']}) {
  return (
    <nav aria-label="Table of contents" className={styles.contents}>
      <span>
        <ListUnorderedIcon /> On this page
      </span>
      <ol>
        {toc.map(({id, text, depth}, index) => (
          <li key={index} data-depth={depth}>
            <a href={'#article-' + encodeURIComponent(id)}>{text}</a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export default function Article(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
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
      <main className={styles.reader}>
        <div className={styles.links}>
          <a className={community.back} href={feedUrl({kind: 'article'})}>
            <ArrowLeftIcon /> Articles
          </a>
          {threadUrl && (
            <a href="#comments">
              <CommentIcon /> Comments
            </a>
          )}
          {session.viewer && <BookmarkButton entry={article} />}
        </div>
        <div className={styles.layout}>
          <article>
            <header className={styles.byline}>
              <Author author={author} createdAt={createdAt} />
              <BylineFollow author={author} following={following} viewer={session.viewer} />
              <span>{body.readingTime} min read</span>
            </header>
            {body.toc.length > 0 && (
              <details className={styles.mobile}>
                <summary>On this page</summary>
                <Contents toc={body.toc} />
              </details>
            )}
            {/* Only the server-sanitized, immutable copy from the private bucket reaches this sink. */}
            {!/<h1[ >]/.test(body.html) && <h1>{title}</h1>}
            <div
              className={'markdown-body ' + styles.prose}
              lang={body.lang}
              dangerouslySetInnerHTML={{__html: body.html}}
            />
            <footer className={styles.footer}>
              {body.tags.length > 0 && (
                <div aria-label="Tags" className={styles.tags} role="list">
                  {body.tags.map((tag, index) => (
                    <span key={index} role="listitem">
                      {topics.has(tag.toLowerCase()) ? <Topic name={tag.toLowerCase()} /> : '#' + tag}
                    </span>
                  ))}
                </div>
              )}
              <a href={canonicalUrl} rel="ugc noreferrer">
                Originally published on {new URL(canonicalUrl).hostname} <ArrowUpRightIcon />
              </a>
              {!!translations?.length && (
                <nav aria-label="Other languages" className={styles.languages}>
                  Also available in
                  {translations.map(({lang, label, canonicalUrl}, index) => (
                    <a key={index} href={canonicalUrl} lang={lang} hrefLang={lang} rel="ugc noreferrer">
                      {label}
                    </a>
                  ))}
                </nav>
              )}
            </footer>
          </article>
          {body.toc.length > 0 && (
            <aside className={styles.rail}>
              <Contents toc={body.toc} />
            </aside>
          )}
          {threadUrl && (
            <section id="comments" aria-label="Article discussion" className={styles.comments}>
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
