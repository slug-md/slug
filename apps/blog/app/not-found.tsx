import {BlogShellBody} from '../src/components/BlogShell'
import {NextPrimerLink} from '../src/components/NextPrimerLink'
import styles from '../src/components/Listing.module.css'
import {ProfileRail} from '../src/components/ProfileRail'
import {getMessages} from '../src/lib/i18n'
import {getPublication} from '../src/lib/publication'

export default function NotFoundPage() {
  const {site} = getPublication()
  const messages = getMessages(site.lang)

  return (
    <BlogShellBody rail={<ProfileRail lang={site.lang} license={site.license} profile={site.profile} />}>
      <section className={styles.emptyPanel} data-route="not-found">
        <h1>{messages.notFound.heading}</h1>
        <p>{messages.notFound.body}</p>
        <p>
          <NextPrimerLink href="/">{messages.notFound.backHome}</NextPrimerLink>
        </p>
      </section>
    </BlogShellBody>
  )
}
