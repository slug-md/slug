import type {Session} from '../src/api'
import type {FollowStatus, Profile} from '../src/model'
import {Header} from '../src/Header'
import {ProfilePage} from '../src/Profile'
import {RenderTime} from '../src/shared'

type Props = {session: Session; data: Profile; follow: FollowStatus; now: number; canonical: string; archive: boolean}

export default function User(props: Props) {
  const {session, data, follow, now, canonical, archive} = props
  return (
    <RenderTime value={now}>
      <Header session={session} profile={data.author.id} />
      <ProfilePage initial={data} follow={follow} viewer={session.viewer} canonical={canonical} archive={archive} />
    </RenderTime>
  )
}
