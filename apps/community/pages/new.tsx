import type {Session} from '../src/api'
import {Header} from '../src/Header'
import {Metadata} from '../src/Metadata'
import {NewPost} from '../src/Thread'

export default function New(props: {session: Session; topic: string}) {
  return (
    <>
      <Metadata title="New post" noindex />
      <Header session={props.session} create topic={props.topic} />
      <NewPost {...props} />
    </>
  )
}
