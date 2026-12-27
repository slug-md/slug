import type {AppProps} from 'next/app'
import '@primer/primitives/dist/css/primitives.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import 'github-markdown-css/github-markdown.css'
import '../src/style.css'

export default function App({Component, pageProps}: AppProps) {
  return <Component {...pageProps} />
}
