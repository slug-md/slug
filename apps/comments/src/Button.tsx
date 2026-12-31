import {omit, Show, type Component} from 'solid-js'
import type {ComponentProps} from '@solidjs/web'
import styles from './Button.module.css'

interface ButtonStyleProps {
  variant?: 'danger' | 'default' | 'primary' | 'invisible'
  size?: 'small' | 'medium'
  block?: boolean
  leadingVisual?: Component
}

function buttonClass({variant = 'default', size, block}: ButtonStyleProps) {
  return [styles.button, styles[variant], size === 'small' && styles.small, block && styles.block]
}

export function Button(props: ButtonStyleProps & ComponentProps<'button'>) {
  const rest = omit(props, 'variant', 'size', 'block', 'leadingVisual', 'class', 'type', 'children')
  return (
    <button type={props.type ?? 'button'} class={[buttonClass(props), props.class]} {...rest}>
      <Show keyed when={props.leadingVisual}>
        {Icon => <Icon />}
      </Show>
      {props.children}
    </button>
  )
}

export function LinkButton(props: ButtonStyleProps & ComponentProps<'a'>) {
  const rest = omit(props, 'variant', 'size', 'block', 'leadingVisual', 'class', 'children')
  return (
    <a class={[buttonClass(props), props.class]} {...rest}>
      <Show keyed when={props.leadingVisual}>
        {Icon => <Icon />}
      </Show>
      {props.children}
    </a>
  )
}
