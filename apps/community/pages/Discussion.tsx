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
  const {session, data, following, now, canonical, archive} = props
  return (
    <RenderTime value={now}>
      <Header session={session} post={data.post.id} />
      <DiscussionPage canonical={canonical} initial={data} session={session} following={following} archive={archive} />
    </RenderTime>
  )
}
