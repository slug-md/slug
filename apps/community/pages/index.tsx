import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../src/api'
import {Timeline, type Filters} from '../src/Feed'
import {FollowingSignIn} from '../src/Following'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {PageError} from '../src/PageError'
import {RenderTime} from '../src/shared'
import type {Feed, FollowingList} from '../src/model'
import {timeline} from '../worker/render'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return timeline(context)
}

type Props =
  | {
      session: Session
      data: Feed
      authors: FollowingList | null
      filters: Filters
      archive: boolean
      now: number
      canonical: string
    }
  | {session: Session; signIn: true}
  | {error: string}

export default function Home(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  if ('signIn' in props) return <FollowingSignIn session={props.session} />
  const {session, data, authors, filters, now, canonical, archive} = props
  const posts =
    filters.kind === 'article'
      ? 'Articles'
      : filters.kind === 'discussion'
        ? 'Discussions'
        : archive
          ? 'Older posts'
          : 'Latest posts'
  const title = filters.topic ? posts + ' in #' + filters.topic : posts
  return (
    <RenderTime value={now}>
      <Metadata
        title={authors ? 'Following' : title}
        canonical={authors ? undefined : canonical}
        noindex={!!authors || !!filters.q || !data.items.length}
        description={authors ? undefined : title + ' from people who write and build on the web with Slug.'}
      />
      <Header session={session} filters={filters} />
      <Timeline feed={data} authors={authors} session={session} filters={filters} archive={archive} />
    </RenderTime>
  )
}
