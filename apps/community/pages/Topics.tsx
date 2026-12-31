import type {Session} from '../src/api'
import {FollowingSignIn} from '../src/Following'
import type {TopicList} from '../src/model'
import {TopicsPage} from '../src/Topics'

type Props =
  | {session: Session; list: TopicList; q: string; following: boolean; archive: boolean; canonical: string; now: number}
  | {session: Session; signIn: true}

export default function Directory(props: Props) {
  if ('signIn' in props) return <FollowingSignIn session={props.session} />
  return <TopicsPage {...props} />
}
