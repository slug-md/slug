import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import * as icons from '@primer/octicons-react'

// Keep the full catalog on the build/server side. ArrowRightIcon becomes arrow-right.
const navigationIcons = new Map(
  Object.entries(icons).map(([key, Icon]) => [
    key.replace(/Icon$/, '').replace(/(?!^)[A-Z]/g, '-$&').toLowerCase(),
    Icon,
  ]),
)

export function isNavigationIcon(name: string) {
  return navigationIcons.has(name)
}

// Only trusted Octicon markup enters the publication model, never user-provided SVG.
export function renderNavigationIcon(name: string) {
  const Icon = navigationIcons.get(name)
  if (!Icon) throw new Error(`Unknown Octicon: ${name}`)
  return renderToStaticMarkup(createElement(Icon, {size: 16}))
}
