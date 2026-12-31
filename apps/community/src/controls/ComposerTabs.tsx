import {flush} from 'solid-js'
import {Textarea} from './Fields'
import type {JSX} from '@solidjs/web'
import styles from './ComposerTabs.module.css'

interface Props {
  label: string
  hint: JSX.Element
  preview: JSX.Element
  previewing: boolean
  onPreviewChange: (previewing: boolean) => void
  value: string
  onChange: (value: string) => void
  disabled: boolean
  id: string
}

export function ComposerTabs(props: Props) {
  const writeTabId = () => props.id + '-write'
  const previewTabId = () => props.id + '-preview'
  const hintId = () => props.id + '-hint'
  let editor!: HTMLTextAreaElement
  let writeTab!: HTMLButtonElement
  let previewTab!: HTMLButtonElement

  function selectWrite() {
    props.onPreviewChange(false)
    flush()
    editor.focus()
  }

  // Move focus without fetching a preview until the user activates the tab.
  function navigate(event: KeyboardEvent) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const next = event.currentTarget === writeTab ? previewTab : writeTab
      next.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const next = event.key === 'Home' ? writeTab : previewTab
      next.focus()
    }
  }

  return (
    <div class={styles.tabs}>
      <div class={styles.tabNav}>
        <div role="tablist" aria-label={props.label} class={styles.tabList}>
          <button
            ref={node => (writeTab = node)}
            id={writeTabId()}
            type="button"
            role="tab"
            aria-selected={props.previewing ? 'false' : 'true'}
            tabindex={props.previewing ? -1 : 0}
            disabled={props.disabled}
            class={styles.tab}
            onClick={selectWrite}
            onKeyDown={navigate}
          >
            Write
          </button>
          <button
            ref={node => (previewTab = node)}
            id={previewTabId()}
            type="button"
            role="tab"
            aria-selected={props.previewing ? 'true' : 'false'}
            tabindex={props.previewing ? 0 : -1}
            disabled={props.disabled}
            class={styles.tab}
            onClick={() => props.onPreviewChange(true)}
            onKeyDown={navigate}
          >
            Preview
          </button>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby={writeTabId()} hidden={props.previewing}>
        <div class={styles.tabPanelInner}>
          <Textarea
            ref={node => (editor = node)}
            block
            id={props.id}
            name="body"
            rows={4}
            aria-label={props.label}
            aria-describedby={hintId()}
            placeholder="Join the conversation…"
            value={props.value}
            maxlength={8000}
            required={!props.previewing}
            disabled={props.disabled}
            class={styles.textarea}
            onInput={event => props.onChange(event.currentTarget.value)}
          />
          <div class={styles.hints} id={hintId()}>
            {props.hint}
          </div>
        </div>
      </div>

      <div
        role="tabpanel"
        aria-labelledby={previewTabId()}
        hidden={!props.previewing}
        tabindex={props.previewing ? 0 : undefined}
      >
        <div class={styles.tabPanelInner}>
          <div class={styles.preview}>{props.previewing && props.preview}</div>
        </div>
      </div>
    </div>
  )
}
