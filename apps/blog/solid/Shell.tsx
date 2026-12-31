import {INTERFACE_LANGUAGES} from '@slug/contract'
import {createMemo, createSignal, For, onSettled, Show} from 'solid-js'
import type {JSX} from '@solidjs/web'
import type {NavigationItem} from '../src/build/sections'
import type {ProfileStatusRecord, SiteRecord} from '../src/build/types'
import {normalizeNavRoute, siteHref} from '../src/lib/href'
import {languageNames, resolveLocaleKey} from '../src/lib/i18n'
import shell from '../src/components/BlogShell.module.css'
import nav from '../src/components/NavigationBar.module.css'
import tabs from './Shell.module.css'
import {useLanguage} from './Language'
import {ThemeToggle} from './ThemeToggle'
import {Icon} from './Icon'

interface Tab {
  href: string
  label: string
  lang?: string
  current?: 'page' | 'location'
  name?: string
  count?: number
  icon?: JSX.Element
}

function focusTab(event: KeyboardEvent) {
  const current = event.target
  if (!(current instanceof HTMLElement)) return
  const menu = current.closest('[role=menu]')
  const group = menu ?? current.closest('nav')
  if (!group) return
  const keys = menu ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft']
  if (![...keys, 'Home', 'End'].includes(event.key)) return
  const targets = Array.from(
    group.querySelectorAll<HTMLElement>(menu ? '[role=menuitem]' : 'li a[href], button'),
  ).filter(el => getComputedStyle(el).visibility !== 'hidden')
  const index = targets.indexOf(current)
  if (index < 0) return
  event.preventDefault()
  const next =
    event.key === 'Home' ? 0 : event.key === 'End' ? targets.length - 1 : index + (event.key === keys[0] ? 1 : -1)
  targets[(next + targets.length) % targets.length]?.focus()
}

export function Tabs(props: {label: string; items: Tab[]; navClass?: string; onFit?: (compact: boolean) => void}) {
  const ui = useLanguage()
  const [limit, setLimit] = createSignal(Infinity)
  const [opened, setOpened] = createSignal(false)
  const overflow = () => limit() < props.items.length
  const menuId = () => (props.onFit ? 'primary-more' : 'article-languages-more')
  let host!: HTMLElement
  let list!: HTMLUListElement
  let more!: HTMLButtonElement

  onSettled(() => {
    // Keep the original row measurable even when some links are in the menu.
    // Older browsers and script-free pages keep a wrapping row of real links.
    if (!('popover' in HTMLElement.prototype)) return
    function measure() {
      const style = getComputedStyle(host)
      const width = host.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd)
      if (width <= 0) return
      const natural = list.getBoundingClientRect().width + 4
      const compact = host.closest('[data-theme-compact="true"]') && !matchMedia('(max-width: 767px)').matches
      // The expanded artwork reserves 100px more space than the compact button.
      props.onFit?.(natural > width - (compact ? 100 : 0))
      if (natural <= width) {
        setLimit(Infinity)
        return
      }
      // The overflow trigger occupies 79px at the standard font size,
      // with an 8px gap. Once mounted, measure it at the reader's font size.
      const edge = list.getBoundingClientRect().left + width - (more?.getBoundingClientRect().width || 79) - 8
      setLimit(Array.from(list.children).filter(item => item.getBoundingClientRect().right <= edge).length)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    observer.observe(list)
    measure()
    return () => observer.disconnect()
  })
  function menuToggle(event: ToggleEvent) {
    const open = event.newState === 'open'
    setOpened(open)
    if (open && event.currentTarget instanceof HTMLElement) {
      event.currentTarget.querySelector('a')?.focus({preventScroll: true})
    }
  }
  return (
    <nav
      ref={el => {
        host = el
      }}
      aria-label={props.label}
      class={[tabs.bar, props.navClass ?? tabs.inset]}
    >
      <div class={tabs.clip}>
        <ul
          class={tabs.list}
          ref={el => {
            list = el
          }}
        >
          <For each={props.items} keyed={item => item.href}>
            {(item, index) => (
              <li class={tabs.item} aria-hidden={index() >= limit() ? 'true' : undefined}>
                <a
                  class={tabs.link}
                  onKeyDown={focusTab}
                  href={item().href}
                  data-nav-tab={item().name}
                  aria-current={item().current}
                  lang={item().lang}
                  hreflang={item().lang}
                  dir={item().lang ? 'auto' : undefined}
                >
                  {item().name && (
                    <span class={tabs.icon} aria-hidden="true">
                      {item().icon}
                    </span>
                  )}
                  <span class={tabs.text} data-content={item().label}>
                    {item().label}
                  </span>
                  {item().count !== undefined && (
                    <span class={tabs.counter} data-component="counter">
                      <span aria-hidden="true">{item().count}</span>
                    </span>
                  )}
                </a>
              </li>
            )}
          </For>
        </ul>
      </div>
      <Show when={overflow()}>
        <button
          ref={el => {
            more = el
          }}
          type="button"
          data-component="overflow-menu-button"
          aria-label={ui.messages.search.more}
          aria-expanded={opened() ? 'true' : 'false'}
          aria-controls={menuId()}
          aria-haspopup="menu"
          popovertarget={menuId()}
          class={tabs.link + ' ' + tabs.more}
          onKeyDown={focusTab}
          data-current={props.items.slice(limit()).some(t => t.current) ? 'true' : undefined}
        >
          More <Icon name="triangle-down" class={tabs.arrow} />
        </button>
        <div
          id={menuId()}
          class={tabs.menu}
          popover="auto"
          role={opened() ? 'menu' : undefined}
          aria-label={props.label}
          onBeforeToggle={event => {
            if (event.newState === 'open') {
              const box = more.getBoundingClientRect()
              const menu = event.currentTarget
              menu.style.top = box.bottom + 'px'
              menu.style.right = Math.max(8, window.innerWidth - box.right) + 'px'
            }
          }}
          onToggle={menuToggle}
        >
          <For each={props.items.slice(limit())}>
            {item => (
              <a
                role="menuitem"
                class={tabs.option}
                onKeyDown={focusTab}
                href={item.href}
                lang={item.lang}
                hreflang={item.lang}
                aria-current={item.current}
                onClick={event => event.currentTarget.parentElement?.hidePopover()}
              >
                {item.label}
                {item.count !== undefined && (
                  <span class={tabs.counter} data-component="counter">
                    <span aria-hidden="true">{item.count}</span>
                  </span>
                )}
              </a>
            )}
          </For>
        </div>
      </Show>
    </nav>
  )
}

interface ShellProps {
  site: SiteRecord
  nav: NavigationItem[]
  path: string
  children: JSX.Element
  search: JSX.Element
}

function Navigation(props: Omit<ShellProps, 'children'>) {
  const ui = useLanguage()
  const author = () => props.site.profile.name || props.site.profile.login
  const route = createMemo(() => normalizeNavRoute(props.path, ''))
  const active = createMemo(
    () =>
      props.nav
        .filter(item => route() === item.path || route().startsWith(item.path + '/'))
        .sort((a, b) => b.path.length - a.path.length)[0],
  )
  const items = createMemo<Tab[]>(() =>
    props.nav.map(item => ({
      name: item.path.slice(1) || 'home',
      href: siteHref(props.site.encodedBasePath, item.path),
      count: item.count,
      get label() {
        return item.labelKey ? ui.messages.nav[item.labelKey] : item.label
      },
      get current() {
        return active() === item ? (route() === item.path ? ('page' as const) : ('location' as const)) : undefined
      },
      get icon() {
        return <>{item.iconSvg ? <Icon svg={item.iconSvg} /> : <Icon name={item.path === '/' ? 'book' : 'log'} />}</>
      },
    })),
  )
  const [mobile, setMobile] = createSignal(false)
  const [stuck, setStuck] = createSignal(false)
  const [away, setAway] = createSignal(false)
  const [narrow, setNarrow] = createSignal(false)
  const sticky = () => stuck() && !mobile()
  const compact = () => mobile() || sticky() || narrow()
  onSettled(() => {
    const mq = matchMedia('(max-width: 767px)')
    function resize() {
      setMobile(mq.matches)
    }
    resize()
    mq.addEventListener('change', resize)
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.target.hasAttribute('data-nav-sentinel'))
            setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0)
          else setAway(!entry.isIntersecting && entry.boundingClientRect.bottom <= 64)
        }
      },
      {threshold: [0, 1]},
    )
    for (const el of document.querySelectorAll('[data-nav-sentinel],[data-profile-avatar-sentinel]'))
      observer.observe(el)
    return () => {
      mq.removeEventListener('change', resize)
      observer.disconnect()
    }
  })
  return (
    <div
      class={nav.root}
      data-nav-stuck={sticky() ? 'true' : 'false'}
      data-theme-compact={compact() ? 'true' : 'false'}
    >
      {sticky() && away() && (
        <a class={nav.compactIdentity} data-compact-identity="true" href={siteHref(props.site.encodedBasePath, '/')}>
          {props.site.profile.avatarUrl ? (
            <img alt="" class={nav.compactAvatar} width={24} height={24} src={props.site.profile.avatarUrl} />
          ) : (
            <span class={nav.compactAvatarFallback}>{initial(author())}</span>
          )}
          <span class={nav.compactName}>{author()}</span>
        </a>
      )}
      <div class={nav.tabsHost}>
        <Tabs label={ui.messages.controls.primary} items={items()} navClass={nav.tabs} onFit={setNarrow} />
      </div>
      {props.search}
      <Show when={ui.preference !== undefined}>
        <label class={nav.language} title={ui.messages.controls.language}>
          <Icon name="globe" />
          <select
            class={nav.languageSelect}
            aria-label={ui.messages.controls.language}
            value={ui.preference}
            onChange={event => ui.choose(event.currentTarget.value)}
          >
            <option value="">
              {ui.messages.controls.siteDefault} ({languageNames[resolveLocaleKey(ui.siteLang)]})
            </option>
            <For each={INTERFACE_LANGUAGES}>
              {key => (
                <option value={key} lang={key}>
                  {languageNames[key]}
                </option>
              )}
            </For>
          </select>
        </label>
      </Show>
      <div aria-hidden="true" class={nav.themeSpacer} />
      <div class={nav.themeDock}>
        <ThemeToggle compact={compact()} />
      </div>
    </div>
  )
}

function initial(name: string) {
  return (Array.from(name.trim())[0] ?? 'B').toUpperCase()
}

function Status(props: {status: ProfileStatusRecord; mobile?: boolean}) {
  const ui = useLanguage()
  const text = () => props.status.message ?? (props.status.busy ? ui.messages.profile.busy : null)
  const suffix = () => props.status.busy && props.status.message && !/\bbusy\b/i.test(props.status.message)
  return (
    <div
      class={props.mobile ? shell.mobileStatus : shell.avatarStatus}
      data-profile-status={props.mobile ? 'mobile' : 'avatar'}
      data-status-busy={props.status.busy ? 'true' : 'false'}
      data-status-expandable={text() ? 'true' : 'false'}
    >
      <span
        aria-hidden={text() && !props.status.emoji ? 'true' : 'false'}
        class={props.mobile ? shell.mobileStatusIcon : shell.avatarStatusIcon}
      >
        {props.status.emoji === ':octocat:' ? <OctofaceIcon /> : props.status.emoji || <Icon name="smiley" />}
      </span>
      {text() && (
        <span class={props.mobile ? shell.mobileStatusMessage : shell.avatarStatusMessage}>
          {text()}
          {suffix() && <span class="sr-only"> ({ui.messages.profile.busy})</span>}
        </span>
      )}
    </div>
  )
}

export function Shell(props: ShellProps) {
  const ui = useLanguage()
  const profile = () => props.site.profile
  const author = () => profile().name || profile().login
  const home = () => siteHref(props.site.encodedBasePath, '/')
  return (
    <div class={shell.root} data-shell-grid="true">
      <div class={shell.avatar} data-identity-rail="true">
        <a class={shell.avatarLink} data-profile-avatar-sentinel="true" href={home()}>
          {profile().avatarUrl ? (
            <img
              alt={ui.messages.profile.avatarAlt(author())}
              class={shell.avatarImage}
              width={296}
              height={296}
              src={profile().avatarUrl}
            />
          ) : (
            <span
              aria-label={ui.messages.profile.avatarAlt(author())}
              class={shell.avatarFallback}
              data-avatar-fallback="true"
              role="img"
            >
              {initial(author())}
            </span>
          )}
        </a>
        {props.site.profile.status && <Status status={props.site.profile.status} />}
      </div>
      <header class={shell.identity}>
        <div class={shell.nameRow}>
          <a class={shell.identityLink} href={home()}>
            <span class={shell.displayName}>{author()}</span>
          </a>
          {profile().pronouns && (
            <span class={shell.pronouns} data-profile-pronouns="true">
              <span aria-hidden="true">·</span>
              <span>{profile().pronouns}</span>
            </span>
          )}
        </div>
        {profile().bio && (
          <p class={shell.bio} lang={ui.siteLang}>
            {profile().bio}
          </p>
        )}
        {props.site.profile.status && <Status status={props.site.profile.status} mobile />}
      </header>
      <div aria-hidden="true" class={shell.navSentinel} data-nav-sentinel="true" />
      <div class={shell.nav}>
        <Navigation site={props.site} nav={props.nav} path={props.path} search={props.search} />
      </div>
      {props.children}
    </div>
  )
}
function OctofaceIcon() {
  return (
    <svg aria-hidden="true" fill="currentColor" height={16} viewBox="0 0 16 16" width={16}>
      <path d="M1.326 1.973a1.2 1.2 0 011.49-.832c.387.112.977.307 1.575.602.586.291 1.243.71 1.7 1.296.022.027.042.056.061.084A13.22 13.22 0 018 3c.67 0 1.289.037 1.861.108l.051-.07c.457-.586 1.114-1.004 1.7-1.295a9.654 9.654 0 011.576-.602 1.2 1.2 0 011.49.832c.14.493.356 1.347.479 2.29.079.604.123 1.28.07 1.936.541.977.773 2.11.773 3.301C16 13 14.5 15 8 15s-8-2-8-5.5c0-1.034.238-2.128.795-3.117-.08-.712-.034-1.46.052-2.12.122-.943.34-1.797.479-2.29zM8 13.065c6 0 6.5-2 6-4.27C13.363 5.905 11.25 5 8 5s-5.363.904-6 3.796c-.5 2.27 0 4.27 6 4.27z" />
      <path d="M4 8a1 1 0 012 0v1a1 1 0 01-2 0V8zm2.078 2.492c-.083-.264.146-.492.422-.492h3c.276 0 .505.228.422.492C9.67 11.304 8.834 12 8 12c-.834 0-1.669-.696-1.922-1.508zM10 8a1 1 0 112 0v1a1 1 0 11-2 0V8z" />
    </svg>
  )
}
