import {Textarea} from '@primer/react'
import {type KeyboardEvent, type ReactNode, useEffect, useId, useRef} from 'react'
import styles from './ComposerTabs.module.css'

interface Props {
  label: string
  writeLabel: ReactNode
  previewLabel: ReactNode
  hint: ReactNode
  preview: ReactNode
  previewing: boolean
  onPreviewChange: (previewing: boolean) => void
  value: string
  onChange: (value: string) => void
  placeholder: string
  disabled: boolean
  canWrite?: boolean
  focusOnMount?: boolean
  id?: string
  maxLength?: number
  required?: boolean
}

export function ComposerTabs({previewing, onPreviewChange, canWrite = true, focusOnMount, ...props}: Props) {
  const baseId = useId()
  const writeTabId = baseId + '-write'
  const previewTabId = baseId + '-preview'
  const hintId = baseId + '-hint'
  const editor = useRef<HTMLTextAreaElement>(null)
  const writeTab = useRef<HTMLButtonElement>(null)
  const previewTab = useRef<HTMLButtonElement>(null)
  const focusWrite = useRef(false)

  // A reply can reopen with either panel active and a selection in the editor.
  useEffect(() => {
    if (focusOnMount || focusWrite.current) {
      if (previewing) previewTab.current?.focus()
      else editor.current?.focus()
    }
    focusWrite.current = false
  }, [focusOnMount, previewing])

  function selectWrite() {
    if (!previewing) return editor.current?.focus()
    focusWrite.current = true
    onPreviewChange(false)
  }

  // Move focus without fetching a preview until the user activates the tab.
  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const next = event.currentTarget === writeTab.current ? previewTab : writeTab
      next.current?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const next = event.key === 'Home' ? writeTab : previewTab
      next.current?.focus()
    }
  }

  return (
    <div className={styles.tabs}>
      <div className={styles.tabNav}>
        <div role="tablist" aria-label={props.label} className={styles.tabList}>
          <button
            ref={writeTab}
            id={writeTabId}
            type="button"
            role="tab"
            aria-selected={!previewing}
            tabIndex={previewing ? -1 : 0}
            disabled={props.disabled}
            className={styles.tab}
            onClick={selectWrite}
            onKeyDown={navigate}
          >
            {props.writeLabel}
          </button>
          <button
            ref={previewTab}
            id={previewTabId}
            type="button"
            role="tab"
            aria-selected={previewing}
            tabIndex={previewing ? 0 : -1}
            disabled={props.disabled}
            className={styles.tab}
            onClick={() => onPreviewChange(true)}
            onKeyDown={navigate}
          >
            {props.previewLabel}
          </button>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby={writeTabId} hidden={previewing}>
        <div className={styles.tabPanelInner}>
          <Textarea
            ref={editor}
            block
            id={props.id}
            name="body"
            rows={4}
            aria-label={props.label}
            aria-describedby={hintId}
            placeholder={props.placeholder}
            value={props.value}
            maxLength={props.maxLength}
            required={props.required && !previewing}
            disabled={!canWrite || props.disabled}
            resize={canWrite ? 'vertical' : 'none'}
            className={styles.textarea}
            onChange={event => props.onChange(event.target.value)}
          />
          <div className={styles.hints} id={hintId}>
            {props.hint}
          </div>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby={previewTabId} hidden={!previewing} tabIndex={previewing ? 0 : undefined}>
        <div className={styles.tabPanelInner}>
          <div className={styles.preview}>{previewing && props.preview}</div>
        </div>
      </div>
    </div>
  )
}
