import {Header} from './Header'
import {Back} from './shared'
import {Metadata} from './Metadata'
import styles from './Community.module.css'

export function PageError(props: {error: string}) {
  return (
    <>
      <Metadata title={props.error} noindex />
      <Header />
      <main class={styles.page}>
        <Back />
        <p role="alert">{props.error}</p>
      </main>
    </>
  )
}
