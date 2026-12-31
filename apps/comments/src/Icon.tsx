import arrowUp from '@primer/octicons/build/svg/arrow-up-16.svg?raw'
import markdown from '@primer/octicons/build/svg/markdown-16.svg?raw'
import markGithub from '@primer/octicons/build/svg/mark-github-16.svg?raw'
import signOut from '@primer/octicons/build/svg/sign-out-16.svg?raw'
import smiley from '@primer/octicons/build/svg/smiley-16.svg?raw'
import styles from './Icon.module.css'

const icons = {'arrow-up': arrowUp, markdown, 'mark-github': markGithub, 'sign-out': signOut, smiley}

export function Icon(props: {name: keyof typeof icons}) {
  // oxlint-disable-next-line solid/no-innerhtml -- Only bundled Octicons SVGs can be selected here.
  return <span aria-hidden="true" class={styles.icon} innerHTML={icons[props.name]} />
}
