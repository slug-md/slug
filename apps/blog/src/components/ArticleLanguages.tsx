'use client'

import {UnderlineNav} from '@primer/react'
import NextLink from 'next/link'
import type {ArticleTranslation} from '../build/types'
import {useLanguage} from './LanguageProvider'
import styles from './ArticlePanel.module.css'

export function ArticleLanguages({current, versions}: {current: string; versions: ArticleTranslation[]}) {
  const {lang, messages} = useLanguage()
  return (
    <div className={styles.languages} lang={lang}>
      <UnderlineNav aria-label={messages.controls.articleLanguage}>
        {versions.map(version => (
          <UnderlineNav.Item
            key={version.lang}
            as={NextLink}
            aria-current={version.lang === current ? 'page' : undefined}
            href={version.href}
            hrefLang={version.lang}
            lang={version.lang}
            dir="auto"
          >
            {version.label}
          </UnderlineNav.Item>
        ))}
      </UnderlineNav>
    </div>
  )
}
