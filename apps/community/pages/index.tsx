import type {Session} from '../src/api'
import {Timeline, type TimelineProps} from '../src/Feed'
import {FollowingSignIn} from '../src/Following'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {RenderTime} from '../src/shared'

type Props = (TimelineProps & {now: number; canonical: string}) | {session: Session; signIn: true}

export default function Home(props: Props) {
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
      <Timeline {...props} />
    </RenderTime>
  )
}
