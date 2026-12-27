'use client'

import {NextPrimerLink} from './NextPrimerLink'
import {useLanguage} from './LanguageProvider'
import styles from './Listing.module.css'

export function NotFound() {
  const {messages} = useLanguage()
  return (
    <section className={styles.emptyPanel} data-route="not-found">
      <h1>{messages.notFound.heading}</h1>
      <p>{messages.notFound.body}</p>
      <p>
        <NextPrimerLink href="/">{messages.notFound.backHome}</NextPrimerLink>
      </p>
    </section>
  )
}
