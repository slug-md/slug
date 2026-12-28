import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../../../src/api'
import type {FollowStatus, Profile} from '../../../src/model'
import {Header} from '../../../src/Header'
import {PageError} from '../../../src/PageError'
import {ProfilePage} from '../../../src/Profile'
import {RenderTime} from '../../../src/shared'
import {member} from '../../../worker/render'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return member(context)
}

type Props =
  | {session: Session; data: Profile; follow: FollowStatus; now: number; canonical: string; archive: boolean}
  | {error: string}

export default function User(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  const {session, data, follow, now, canonical, archive} = props
  return (
    <RenderTime value={now}>
      <Header session={session} profile={data.author.id} />
      <ProfilePage initial={data} follow={follow} viewer={session.viewer} canonical={canonical} archive={archive} />
    </RenderTime>
  )
}
