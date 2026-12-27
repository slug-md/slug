import type {Session} from '../src/api'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {NewPost} from '../src/Thread'
import {newPost} from '../worker/render'

export async function getServerSideProps() {
  return newPost()
}

export default function New({session}: {session: Session}) {
  return (
    <>
      <Metadata title="New post" noindex />
      <Header session={session} create />
      <NewPost session={session} />
    </>
  )
}
