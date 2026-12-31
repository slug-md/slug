import {omit, type Component} from 'solid-js'
import type {ComponentProps} from '@solidjs/web'
import styles from './Fields.module.css'

export {Button, LinkButton} from 'comments/Button'

export function TextInput(props: ComponentProps<'input'> & {block?: boolean; leadingVisual?: Component}) {
  const input = omit(props, 'block', 'leadingVisual', 'class')
  return (
    <span class={[styles.input, props.block && styles.block]}>
      {props.leadingVisual && (
        <span class={styles.visual}>
          <props.leadingVisual />
        </span>
      )}
      <input class={[styles.field, props.leadingVisual && styles.withVisual, props.class]} {...input} />
    </span>
  )
}

export function Textarea(props: ComponentProps<'textarea'> & {block?: boolean}) {
  const field = omit(props, 'block', 'class')
  return <textarea class={[styles.field, styles.textarea, props.block && styles.block, props.class]} {...field} />
}
