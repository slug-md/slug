import {BlogShellBody} from '../src/components/BlogShell'
import {NotFound} from '../src/components/NotFound'
import {ProfileRail} from '../src/components/ProfileRail'
import {getPublication} from '../src/lib/publication'

export default function NotFoundPage() {
  const {site} = getPublication()

  return (
    <BlogShellBody rail={<ProfileRail license={site.license} profile={site.profile} />}>
      <NotFound />
    </BlogShellBody>
  )
}
