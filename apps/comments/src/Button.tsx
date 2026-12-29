import type {JSX} from '@solidjs/web'
import clsx from 'clsx'
import styles from './Button.module.css'

interface ButtonStyleProps {
  variant?: 'default' | 'primary' | 'invisible'
  size?: 'small' | 'medium'
  class?: string
  children: JSX.Element
}

function buttonClass(props: ButtonStyleProps) {
  return clsx(styles.button, styles[props.variant ?? 'default'], props.size === 'small' && styles.small, props.class)
}

interface ButtonProps extends ButtonStyleProps {
  type?: 'button' | 'submit'
  disabled?: boolean
  onClick?: () => void
}

export function Button(props: ButtonProps) {
  return (
    <button
      type={props.type ?? 'button'}
      class={buttonClass(props)}
      disabled={props.disabled}
      onClick={() => props.onClick?.()}
    >
      {props.children}
    </button>
  )
}

interface LinkButtonProps extends ButtonStyleProps {
  href: string
  target?: '_self' | '_blank'
  rel?: string
}

export function LinkButton(props: LinkButtonProps) {
  return (
    <a href={props.href} target={props.target} rel={props.rel} class={buttonClass(props)}>
      {props.children}
    </a>
  )
}
