import {createMemo, For, Show} from 'solid-js'
import type {LicenseRecord, ProfileRecord, SocialAccountProvider} from '../src/build/types'
import styles from '../src/components/ProfileRail.module.css'
import {Icon} from './Icon'
import {useLanguage} from './Language'

export function LicenseFooter(props: {license: LicenseRecord | null}) {
  const ui = useLanguage()
  return (
    <Show keyed when={props.license}>
      {license => (
        <footer class={styles.license} data-license-footer="true">
          <h2 class={styles.heading}>{ui.messages.profile.license}</h2>
          <p class={styles.licenseText}>
            {license.url ? (
              <a class={styles.licenseLink} href={license.url} rel="noopener noreferrer" target="_blank">
                {license.name}
              </a>
            ) : (
              license.name
            )}
          </p>
        </footer>
      )}
    </Show>
  )
}

interface ProfileRailProps {
  profile: ProfileRecord & {
    socialIcons?: Partial<Record<SocialAccountProvider, string>>
    socialLabels?: Partial<Record<SocialAccountProvider, string | null>>
  }
  license: LicenseRecord | null
}

interface Contact {
  icon: 'mark-github' | 'organization' | 'location' | 'mail' | 'link'
  label: string
  href?: string
  provider?: SocialAccountProvider
  ariaLabel?: string
  svg?: string
}

function profileContacts(profile: ProfileRailProps['profile']) {
  const contacts: Contact[] = []
  if (profile.login) contacts.push({icon: 'mark-github', label: '@' + profile.login, href: profile.url})
  if (profile.company) contacts.push({icon: 'organization', label: profile.company})
  if (profile.location) contacts.push({icon: 'location', label: profile.location})
  if (profile.email) contacts.push({icon: 'mail', label: profile.email, href: 'mailto:' + profile.email})
  if (profile.websiteUrl)
    contacts.push({icon: 'link', label: profile.websiteUrl.replace(/^https?:\/\//i, ''), href: profile.websiteUrl})
  for (const account of profile.socialAccounts) {
    const label = profile.socialLabels?.[account.provider]
    contacts.push({
      icon: 'link',
      svg: profile.socialIcons?.[account.provider],
      provider: account.provider,
      label: account.displayName,
      ariaLabel: label ? `${account.displayName} (${label})` : undefined,
      href: account.url,
    })
  }

  return contacts
}

export function ProfileRail(props: ProfileRailProps) {
  const ui = useLanguage()
  const contacts = createMemo(() => profileContacts(props.profile))
  return (
    <aside aria-label={ui.messages.profile.ariaLabel} class={styles.root} data-profile-sidebar="true">
      {contacts().length > 0 && (
        <section aria-label={ui.messages.profile.detailsAriaLabel} class={styles.section}>
          <h2 class={styles.heading}>{ui.messages.profile.heading}</h2>
          <ul class={styles.contactList}>
            <For each={contacts()}>
              {item => (
                <li class={styles.contactItem} data-social-provider={item.provider?.toLowerCase()}>
                  {item.svg ? (
                    <Icon class={styles.contactIcon} svg={item.svg} />
                  ) : (
                    <span aria-hidden="true" class={styles.contactIcon}>
                      <Icon name={item.icon} size={16} />
                    </span>
                  )}
                  {item.href ? (
                    <a
                      aria-label={item.ariaLabel}
                      class={[styles.contactLink, item.icon === 'mark-github' && styles.loginLink]}
                      href={item.href}
                      rel={item.href.startsWith('http') ? 'noopener noreferrer' : undefined}
                      target={item.href.startsWith('http') ? '_blank' : undefined}
                    >
                      {item.label}
                    </a>
                  ) : (
                    <span class={styles.contactText}>{item.label}</span>
                  )}
                </li>
              )}
            </For>
          </ul>
        </section>
      )}
      <LicenseFooter license={props.license} />
    </aside>
  )
}
