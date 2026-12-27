import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../../../src/api'
import {Header} from '../../../src/Header'
import {Metadata} from '../../../src/Metadata'
import {PageError} from '../../../src/PageError'
import {RenderTime} from '../../../src/shared'
import {DiscussionPage} from '../../../src/Thread'
import type {Thread} from '../../../src/model'
import {discussion} from '../../../worker/render'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return discussion(context)
}

type Props = {session: Session; data: Thread; now: number; canonical: string; archive: boolean} | {error: string}

export default function Discussion(props: Props) {
  if ('error' in props) return <PageError error={props.error} />
  const {session, data, now, canonical, archive} = props
  return (
    <RenderTime value={now}>
      <Metadata title={data.post.title} canonical={canonical} description={data.post.excerpt} thread={data} />
      <Header session={session} post={data.post.id} />
      <DiscussionPage initial={data} session={session} archive={archive} />
    </RenderTime>
  )
}
