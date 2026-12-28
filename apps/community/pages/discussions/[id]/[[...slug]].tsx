import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../../../src/api'
import {Header} from '../../../src/Header'
import {PageError} from '../../../src/PageError'
import {RenderTime} from '../../../src/shared'
import {DiscussionPage} from '../../../src/Thread'
import type {Thread} from '../../../src/model'
import {discussion} from '../../../worker/render'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return discussion(context)
}

type Props =
  | {session: Session; data: Thread; following: boolean | null; now: number; canonical: string; archive: boolean}
  | {error: string}

export default function Discussion(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  const {session, data, following, now, canonical, archive} = props
  return (
    <RenderTime value={now}>
      <Header session={session} post={data.post.id} />
      <DiscussionPage canonical={canonical} initial={data} session={session} following={following} archive={archive} />
    </RenderTime>
  )
}
