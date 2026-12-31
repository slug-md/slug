import type {Session} from '../src/api'
import {AuthorsPage, FollowingSignIn} from '../src/Following'
import type {FollowingList} from '../src/model'

type Props = {session: Session; list: FollowingList; archive: boolean} | {session: Session; signIn: true}

export default function Authors(props: Props) {
  return <>{'signIn' in props ? <FollowingSignIn session={props.session} /> : <AuthorsPage {...props} />}</>
}
