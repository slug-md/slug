import {createRequire} from 'node:module'

// Keep the catalog in Node. Only selected, trusted SVGs enter the publication.
const icons: Record<string, {toSVG(options: {height: number; fill: string}): string}> = createRequire(import.meta.url)(
  '@primer/octicons',
)

export function isNavigationIcon(name: string) {
  return Object.hasOwn(icons, name)
}

export function renderNavigationIcon(name: string) {
  if (!isNavigationIcon(name)) throw new Error(`Unknown Octicon: ${name}`)
  return icons[name].toSVG({height: 16, fill: 'currentColor'})
}
