import type {Session} from '../src/api'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {NewPost} from '../src/Thread'
import {newPost} from '../worker/render'

export async function getServerSideProps() {
  return newPost()
}

export default function New({session, topic}: {session: Session; topic: string}) {
  return (
    <>
      <Metadata title="New post" noindex />
      <Header session={session} create topic={topic} />
      <NewPost session={session} topic={topic} />
    </>
  )
}
