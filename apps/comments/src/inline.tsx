import {render} from '@solidjs/web'
import {Thread} from './Discussion'
import {CommentLanguage} from './i18n'
import type * as api from './inline-api'
import '../app/style.css'

export const mountDiscussion: typeof api.mountDiscussion = (element, options) => {
  const language = () => options.language
  return render(
    () => (
      <CommentLanguage value={language}>
        <Thread params={new URLSearchParams(options.query)} loginUrl={options.loginUrl} />
      </CommentLanguage>
    ),
    element,
  )
}
