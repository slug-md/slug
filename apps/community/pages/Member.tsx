import type {Session} from '../src/api'
import type {FollowStatus, Profile} from '../src/model'
import {Header} from '../src/Header'
import {ProfilePage} from '../src/Profile'
import {RenderTime} from '../src/shared'

type Props = {session: Session; data: Profile; follow: FollowStatus; now: number; canonical: string; archive: boolean}

export default function User(props: Props) {
  return (
    <RenderTime value={props.now}>
      <Header session={props.session} profile={props.data.author.id} />
      <ProfilePage
        initial={props.data}
        follow={props.follow}
        viewer={props.session.viewer}
        canonical={props.canonical}
        archive={props.archive}
      />
    </RenderTime>
  )
}
