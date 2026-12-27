import {Header} from './Header'
import {Back} from './shared'
import {Metadata} from './Metadata'
import styles from './Community.module.css'

export function PageError({error}: {error: string}) {
  return (
    <>
      <Metadata title={error} noindex />
      <Header />
      <main className={styles.page}>
        <Back />
        <p role="alert">{error}</p>
      </main>
    </>
  )
}
