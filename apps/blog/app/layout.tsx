import {MarkdownNavigation} from '../src/components/MarkdownNavigation'
import type {Metadata} from 'next'
import type {ReactNode} from 'react'
import {BlogShell} from '../src/components/BlogShell'
import {THEME_INIT_SCRIPT} from '../src/components/theme'
import {getPublication, siteHref} from '../src/lib/publication'
import './globals.css'

export function generateMetadata(): Metadata {
  const {site} = getPublication()
  const authorName = site.profile.name || site.profile.login || 'Blog'
  const siteTitle = site.title || authorName
  return {
    title: {
      default: siteTitle,
      template: `%s · ${siteTitle}`,
    },
    description: site.profile.bio || siteTitle,
    ...(site.profile.avatarUrl
      ? {
          icons: {
            icon: site.profile.avatarUrl,
            shortcut: site.profile.avatarUrl,
            apple: site.profile.avatarUrl,
          },
        }
      : {}),
  }
}

export default function RootLayout({children}: Readonly<{children: ReactNode}>) {
  const publication = getPublication()
  const {site} = publication
  const authorName = site.profile.name || site.profile.login
  const siteTitle = site.title || authorName
  const siteLang = site.lang || 'en'
  const feedHref = siteHref(site.encodedBasePath, '/feed.xml')

  return (
    <html
      data-color-mode="auto"
      data-dark-theme="dark"
      data-light-theme="light"
      data-visual-mode="auto-light"
      lang={siteLang}
      suppressHydrationWarning
    >
      <head>
        <meta content="light dark" name="color-scheme" />
        <script dangerouslySetInnerHTML={{__html: THEME_INIT_SCRIPT}} />
        <link href={feedHref} rel="alternate" title={siteTitle} type="application/atom+xml" />
      </head>
      <body>
        <MarkdownNavigation basePath={site.encodedBasePath} />
        <BlogShell publication={publication}>{children}</BlogShell>
      </body>
    </html>
  )
}
