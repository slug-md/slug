import type {Session} from '../src/api'
import {Header} from '../src/Header'
import {RenderTime} from '../src/shared'
import {DiscussionPage} from '../src/Thread'
import type {Thread} from '../src/model'

type Props = {
  session: Session
  data: Thread
  following: boolean | null
  now: number
  canonical: string
  archive: boolean
}

export default function Discussion(props: Props) {
  return (
    <RenderTime value={props.now}>
      <Header session={props.session} post={props.data.post.id} />
      <DiscussionPage
        canonical={props.canonical}
        initial={props.data}
        session={props.session}
        following={props.following}
        archive={props.archive}
      />
    </RenderTime>
  )
}
