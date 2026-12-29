import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../../src/api'
import {FollowingSignIn} from '../../src/Following'
import type {TopicList} from '../../src/model'
import {PageError} from '../../src/PageError'
import {TopicsPage} from '../../src/Topics'
import {topicDirectory} from '../../worker/render'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return topicDirectory(context)
}

type Props =
  | {session: Session; list: TopicList; q: string; following: boolean; archive: boolean; canonical: string; now: number}
  | {session: Session; signIn: true}
  | {error: string}

export default function Directory(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  if ('signIn' in props) return <FollowingSignIn session={props.session} />
  return <TopicsPage {...props} />
}
