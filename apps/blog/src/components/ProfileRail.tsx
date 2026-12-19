import {LinkIcon, LocationIcon, MailIcon, MarkGithubIcon, OrganizationIcon} from '@primer/octicons-react'
import {Link} from '@primer/react'
import type {LicenseRecord, ProfileRecord, SocialAccountProvider} from '../build/types'
import {getMessages} from '../lib/i18n'
import {SocialProviderIcon, socialProviderLabel} from './SocialProviderIcon'
import styles from './ProfileRail.module.css'

interface LicenseFooterProps {
  license: LicenseRecord | null
  lang?: string
}

export function LicenseFooter({license, lang}: LicenseFooterProps) {
  if (!license) return null
  const messages = getMessages(lang)

  return (
    <footer className={styles.license} data-license-footer="true">
      <h2 className={styles.heading}>{messages.profile.license}</h2>
      <p className={styles.licenseText}>
        {license.url ? (
          <Link className={styles.licenseLink} href={license.url} rel="noopener noreferrer" target="_blank">
            {license.name}
          </Link>
        ) : (
          license.name
        )}
      </p>
    </footer>
  )
}

interface ProfileRailProps {
  profile: ProfileRecord
  license: LicenseRecord | null
  lang?: string
}

export function ProfileRail({profile, license, lang}: ProfileRailProps) {
  const messages = getMessages(lang)
  const contactItems: Array<{
    key: string
    icon: 'github' | 'company' | 'location' | 'email' | 'website' | 'social'
    socialProvider?: SocialAccountProvider
    label: string
    ariaLabel?: string
    href?: string
    isLogin?: boolean
  }> = []

  if (profile.login) {
    contactItems.push({
      key: 'github',
      icon: 'github',
      label: `@${profile.login}`,
      href: profile.url,
      isLogin: true,
    })
  }
  if (profile.company) {
    contactItems.push({
      key: 'company',
      icon: 'company',
      label: profile.company,
    })
  }
  if (profile.location) {
    contactItems.push({
      key: 'location',
      icon: 'location',
      label: profile.location,
    })
  }
  if (profile.email) {
    contactItems.push({
      key: 'email',
      icon: 'email',
      label: profile.email,
      href: `mailto:${profile.email}`,
    })
  }
  if (profile.websiteUrl) {
    contactItems.push({
      key: 'website',
      icon: 'website',
      label: profile.websiteUrl.replace(/^https?:\/\//i, ''),
      href: profile.websiteUrl,
    })
  }
  for (const account of profile.socialAccounts ?? []) {
    const providerName = socialProviderLabel(account.provider)
    contactItems.push({
      key: `social:${account.url}`,
      icon: 'social',
      socialProvider: account.provider,
      label: account.displayName,
      ariaLabel: providerName ? `${account.displayName} (${providerName})` : undefined,
      href: account.url,
    })
  }

  return (
    <aside aria-label={messages.profile.ariaLabel} className={styles.root} data-profile-sidebar="true">
      {contactItems.length > 0 && (
        <section aria-label={messages.profile.detailsAriaLabel} className={styles.section}>
          <h2 className={styles.heading}>{messages.profile.heading}</h2>
          <ul className={styles.contactList}>
            {contactItems.map(item => (
              <li
                className={styles.contactItem}
                data-social-provider={item.socialProvider ? item.socialProvider.toLowerCase() : undefined}
                key={item.key}
              >
                <span aria-hidden="true" className={styles.contactIcon}>
                  {item.icon === 'github' && <MarkGithubIcon size={16} />}
                  {item.icon === 'company' && <OrganizationIcon size={16} />}
                  {item.icon === 'location' && <LocationIcon size={16} />}
                  {item.icon === 'email' && <MailIcon size={16} />}
                  {item.icon === 'website' && <LinkIcon size={16} />}
                  {item.icon === 'social' && item.socialProvider && (
                    <SocialProviderIcon provider={item.socialProvider} size={16} />
                  )}
                </span>
                {item.href ? (
                  <Link
                    aria-label={item.ariaLabel}
                    className={`${styles.contactLink} ${item.isLogin ? styles.loginLink : ''}`}
                    href={item.href}
                    rel={item.href.startsWith('http') ? 'noopener noreferrer' : undefined}
                    target={item.href.startsWith('http') ? '_blank' : undefined}
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span className={styles.contactText}>{item.label}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <LicenseFooter lang={lang} license={license} />
    </aside>
  )
}
