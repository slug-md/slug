import type {ReactNode} from 'react'
import '@primer/primitives/dist/css/primitives.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import 'github-markdown-css/github-markdown.css'
import './document.css'

const EMBED_INIT_SCRIPT =
  "try{if(new URLSearchParams(location.search).get('embed')==='1'&&window.parent!==window)document.documentElement.dataset.embed='true'}catch{}"

export default function Layout({children}: {children: ReactNode}) {
  return (
    <html
      lang="en"
      data-a11y-link-underlines="true"
      data-color-mode="auto"
      data-light-theme="light"
      data-dark-theme="dark"
      suppressHydrationWarning
    >
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="color-scheme" content="light dark" />
        <title>Article discussion · Slug</title>
        <script dangerouslySetInnerHTML={{__html: EMBED_INIT_SCRIPT}} />
      </head>
      <body>{children}</body>
    </html>
  )
}
