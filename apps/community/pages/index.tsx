import type {Session} from '../src/api'
import {Timeline, type TimelineProps} from '../src/Feed'
import {FollowingSignIn} from '../src/Following'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {RenderTime} from '../src/shared'

type FeedProps = TimelineProps & {now: number; canonical: string}
type Props = FeedProps | {session: Session; signIn: true}

export default function Home(props: Props) {
  return <>{'signIn' in props ? <FollowingSignIn session={props.session} /> : <Feed {...props} />}</>
}

function feedTitle({filters, archive}: FeedProps) {
  const posts =
    filters.kind === 'article'
      ? 'Articles'
      : filters.kind === 'discussion'
        ? 'Discussions'
        : archive
          ? 'Older posts'
          : 'Latest posts'
  return filters.topic ? posts + ' in #' + filters.topic : posts
}

function Feed(props: FeedProps) {
  return (
    <RenderTime value={props.now}>
      <Metadata
        title={props.authors ? 'Following' : feedTitle(props)}
        canonical={props.authors ? undefined : props.canonical}
        noindex={!!props.authors || !!props.filters.q || !props.data.items.length}
        description={
          props.authors ? undefined : feedTitle(props) + ' from people who write and build on the web with Slug.'
        }
      />
      <Header session={props.session} filters={props.filters} />
      <Timeline {...props} />
    </RenderTime>
  )
}
