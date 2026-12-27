'use client'

import {INTERFACE_LANGUAGES} from '@slug/contract'
import {BookIcon, GlobeIcon, LogIcon} from '@primer/octicons-react'
import {Avatar, UnderlineNav} from '@primer/react'
import NextLink from 'next/link'
import {usePathname} from 'next/navigation'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import {normalizeNavRoute} from '../lib/href'
import {languageNames, resolveLocaleKey} from '../lib/i18n'
import {useLanguage} from './LanguageProvider'
import {SiteSearch} from './SiteSearch'
import {ThemeToggle} from './ThemeToggle'
import styles from './NavigationBar.module.css'

export interface NavigationBarProps {
  encodedBasePath: string
  exportAliases?: Record<string, string>
  items: import('../build/sections').NavigationItem[]
  authorName: string
  avatarUrl: string
  searchEnabled: boolean
}

/**
 * Difference between expanded theme artwork spacer (`var(--nav-theme-offset) + 140px`)
 * and compact theme button spacer (`var(--nav-theme-offset) + 40px`) on desktop.
 */
const EXPANDED_THEME_EXTRA_PX = 100
const NAV_FIT_SAFETY_BUFFER_PX = 4

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

function subscribeMobile(onStoreChange: () => void): () => void {
  const mq = window.matchMedia('(max-width: 767px)')
  mq.addEventListener('change', onStoreChange)
  return () => mq.removeEventListener('change', onStoreChange)
}

function getMobileSnapshot(): boolean {
  return window.matchMedia('(max-width: 767px)').matches
}

function getMobileServerSnapshot(): boolean {
  return false
}

export function NavigationBar({
  encodedBasePath,
  exportAliases,
  items,
  authorName,
  avatarUrl,
  searchEnabled,
}: NavigationBarProps) {
  const {messages, siteLang, lang, preference, choose} = useLanguage()
  const pathname = usePathname() || '/'
  const route = normalizeNavRoute(pathname, encodedBasePath, exportAliases)
  const active = items
    .filter(i => route === i.path || route.startsWith(i.path + '/'))
    .sort((a, b) => b.path.length - a.path.length)[0]

  const isMobile = useSyncExternalStore(subscribeMobile, getMobileSnapshot, getMobileServerSnapshot)
  const [isStuck, setIsStuck] = useState(false)
  const [showCompactIdentity, setShowCompactIdentity] = useState(false)
  const [compactForSpace, setCompactForSpace] = useState(false)
  const [allTabsFit, setAllTabsFit] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const navSlotRef = useRef<HTMLDivElement | null>(null)

  const evaluateCompactSpace = useCallback(() => {
    const rootEl = rootRef.current
    const container = navSlotRef.current
    if (!rootEl || !container) return

    const nav = container.querySelector<HTMLElement>('nav')
    const list = nav?.querySelector<HTMLElement>('ul')
    if (!nav || !list) return

    const tabItems = Array.from(list.querySelectorAll<HTMLElement>(':scope > li:not([role="presentation"])'))
    if (tabItems.length === 0) {
      setCompactForSpace(false)
      setAllTabsFit(true)
      return
    }

    const currentNavWidth = nav.getBoundingClientRect().width
    if (currentNavWidth <= 0) return

    const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0
    const tabsNaturalWidth =
      tabItems.reduce((sum, item) => sum + item.getBoundingClientRect().width, 0) +
      Math.max(0, tabItems.length - 1) * gap
    const requiredWidth = tabsNaturalWidth + NAV_FIT_SAFETY_BUFFER_PX

    setAllTabsFit(prev => {
      const fitsCurrent = requiredWidth <= currentNavWidth
      return prev === fitsCurrent ? prev : fitsCurrent
    })

    if (getMobileSnapshot()) return

    const domIsCompact = rootEl.getAttribute('data-theme-compact') === 'true'
    const expandedNavWidth = domIsCompact ? currentNavWidth - EXPANDED_THEME_EXTRA_PX : currentNavWidth
    const shouldCompact = requiredWidth > expandedNavWidth

    setCompactForSpace(prev => (prev === shouldCompact ? prev : shouldCompact))
  }, [])

  // Collapse the decorative theme SVG into a compact button before UnderlineNav tabs overflow into "More"
  useIsomorphicLayoutEffect(() => {
    evaluateCompactSpace()

    const container = navSlotRef.current
    const nav = container?.querySelector<HTMLElement>('nav')
    const list = nav?.querySelector<HTMLElement>('ul')
    if (!nav || typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(() => {
      evaluateCompactSpace()
    })
    observer.observe(nav)
    if (list) observer.observe(list)

    return () => observer.disconnect()
  }, [evaluateCompactSpace, isMobile, items, lang])

  // Track sticky threshold and large-avatar scroll visibility on desktop
  useEffect(() => {
    const navSentinel = document.querySelector('[data-nav-sentinel="true"]')
    const avatarSentinel = document.querySelector('[data-profile-avatar-sentinel="true"]')

    const observers: IntersectionObserver[] = []

    if (navSentinel) {
      const obs = new IntersectionObserver(
        entries => {
          const entry = entries[0]
          if (entry) {
            setIsStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0)
          }
        },
        {threshold: [0, 1]},
      )
      obs.observe(navSentinel)
      observers.push(obs)
    }

    if (avatarSentinel) {
      const obs = new IntersectionObserver(
        entries => {
          const entry = entries[0]
          if (entry) {
            setShowCompactIdentity(!entry.isIntersecting && entry.boundingClientRect.bottom <= 64)
          }
        },
        {threshold: [0]},
      )
      obs.observe(avatarSentinel)
      observers.push(obs)
    }

    return () => {
      for (const obs of observers) obs.disconnect()
    }
  }, [])

  // Support arrow-key navigation across visible UnderlineNav links and overflow trigger (U2)
  const handleNavKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const container = navSlotRef.current
    if (!container) return

    const target = event.target as HTMLElement | null
    if (!target) return
    // Do not intercept arrow keys inside an open ActionMenu overlay
    if (target.closest('[role="menu"]')) return

    const candidates = Array.from(
      container.querySelectorAll<HTMLElement>('nav a[href], nav button[data-component="overflow-menu-button"]'),
    ).filter(el => {
      const style = getComputedStyle(el)
      return style.visibility !== 'hidden' && style.display !== 'none' && el.getBoundingClientRect().width > 0
    })

    const currentIndex = candidates.indexOf(target)
    if (currentIndex === -1 || candidates.length === 0) return

    if (event.key === 'ArrowRight') {
      event.preventDefault()
      candidates[(currentIndex + 1) % candidates.length]?.focus()
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      candidates[(currentIndex - 1 + candidates.length) % candidates.length]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      candidates[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      candidates[candidates.length - 1]?.focus()
    }
  }

  const navStuck = isStuck && !isMobile
  const compactIdentityVisible = navStuck && showCompactIdentity
  const compactTheme = isMobile || navStuck || compactForSpace

  return (
    <div
      className={styles.root}
      data-nav-stuck={navStuck ? 'true' : 'false'}
      data-theme-compact={compactTheme ? 'true' : 'false'}
      ref={rootRef}
    >
      {compactIdentityVisible && (
        <NextLink className={styles.compactIdentity} data-compact-identity="true" href="/">
          {avatarUrl ? (
            <Avatar alt="" className={styles.compactAvatar} size={24} src={avatarUrl} />
          ) : (
            <span aria-hidden="true" className={styles.compactAvatarFallback}>
              {(Array.from(authorName.trim())[0] ?? 'B').toUpperCase()}
            </span>
          )}
          <span className={styles.compactName}>{authorName}</span>
        </NextLink>
      )}

      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className={styles.tabsHost}
        data-nav-all-fit={allTabsFit ? 'true' : 'false'}
        onKeyDown={handleNavKeyDown}
        ref={navSlotRef}
      >
        <UnderlineNav
          aria-label={messages.controls.primary}
          className={styles.tabs}
          hideIconsBreakpoint="small"
          variant="flush"
        >
          {items.map(item => (
            <UnderlineNav.Item
              key={item.path}
              aria-current={item === active ? (route === item.path ? 'page' : 'location') : undefined}
              as={NextLink}
              counter={item.count}
              data-nav-tab={item.path.slice(1) || 'home'}
              href={item.path}
              leadingVisual={
                item.iconSvg ? (
                  <span style={{display: 'inline-flex'}} dangerouslySetInnerHTML={{__html: item.iconSvg}} />
                ) : item.path === '/' ? (
                  <BookIcon size={16} />
                ) : (
                  <LogIcon size={16} />
                )
              }
            >
              {item.labelKey ? messages.nav[item.labelKey] : item.label}
            </UnderlineNav.Item>
          ))}
        </UnderlineNav>
      </div>

      {searchEnabled && <SiteSearch basePath={encodedBasePath} lang={lang} />}
      {preference !== undefined && (
        <label className={styles.language} title={messages.controls.language}>
          <GlobeIcon size={16} />
          <select
            className={styles.languageSelect}
            aria-label={messages.controls.language}
            value={preference}
            onChange={event => choose(event.currentTarget.value)}
          >
            <option value="">
              {messages.controls.siteDefault} ({languageNames[resolveLocaleKey(siteLang)]})
            </option>
            {INTERFACE_LANGUAGES.map(key => (
              <option key={key} value={key} lang={key}>
                {languageNames[key]}
              </option>
            ))}
          </select>
        </label>
      )}
      <div aria-hidden="true" className={styles.themeSpacer} />

      <div className={styles.themeDock}>
        <ThemeToggle compact={compactTheme} />
      </div>
    </div>
  )
}
