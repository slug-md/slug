import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../../src/api'
import {AuthorsPage, FollowingSignIn} from '../../src/Following'
import type {FollowingList} from '../../src/model'
import {PageError} from '../../src/PageError'
import {authors} from '../../worker/render'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return authors(context)
}

type Props =
  {session: Session; list: FollowingList; archive: boolean} | {session: Session; signIn: true} | {error: string}

export default function Authors(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  if ('signIn' in props) return <FollowingSignIn session={props.session} />
  return <AuthorsPage {...props} />
}
