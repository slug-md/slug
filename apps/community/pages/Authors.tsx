import type {Session} from '../src/api'
import {AuthorsPage, FollowingSignIn} from '../src/Following'
import type {FollowingList} from '../src/model'

type Props = {session: Session; list: FollowingList; archive: boolean} | {session: Session; signIn: true}

export default function Authors(props: Props) {
  if ('signIn' in props) return <FollowingSignIn session={props.session} />
  return <AuthorsPage {...props} />
}
