'use client'

import {SearchIcon} from '@primer/octicons-react'
import {IconButton} from '@primer/react'
import {useEffect, useRef, useState} from 'react'
import {getMessages} from '../lib/i18n'
import {DocumentSearch} from './DocumentSearch'
import {useSearchReady} from './SearchControls'
import styles from './SiteSearch.module.css'

export function SiteSearch({basePath, lang}: {basePath: string; lang: string}) {
  const ready = useSearchReady()
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const label = getMessages(lang).search.site

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k' ||
        document.querySelector('dialog[open]') ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest('input, textarea, select')))
      )
        return
      event.preventDefault()
      setOpen(true)
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [])

  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])

  if (!ready) return null
  return (
    <>
      <IconButton
        className={styles.button}
        type="button"
        variant="invisible"
        icon={<SearchIcon size={20} />}
        aria-label={label}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k"
        keybindingHint="Mod+k"
        tooltipDirection="s"
        onClick={() => setOpen(true)}
      />
      {open && (
        <dialog className={styles.dialog} ref={dialog} aria-label={label} closedby="any" onClose={() => setOpen(false)}>
          <DocumentSearch basePath={basePath} onClose={() => dialog.current?.close()} />
        </dialog>
      )}
    </>
  )
}
