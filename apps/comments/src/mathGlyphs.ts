import type {SVGCharMap} from 'mathjax-full/js/output/svg/FontData.js'

const loaded = new Map<string, string[]>()
const pending = new Map<string, Promise<void>>()
const missing = new Set<string>()

// The generated font tables keep every metric, so MathJax can lay out the
// whole expression while recording which SVG outlines it needs to paint.
export function deferPaths(chars: SVGCharMap, groups: Record<string, number[]>) {
  for (const [group, codes] of Object.entries(groups)) {
    for (const [index, code] of codes.entries()) {
      Object.defineProperty(chars[code][3]!, 'p', {
        enumerable: true,
        get() {
          const paths = loaded.get(group)
          if (paths) return paths[index]
          missing.add(group)
          return ''
        },
      })
    }
  }
  return chars
}

// Capture all missing outlines during one synchronous conversion. Start their
// requests together before the next formula can reuse the set.
export function withGlyphs<T>(fonts: typeof import('virtual:slug-math-paths').default, convert: () => T) {
  missing.clear()
  const node = convert()
  if (!missing.size) return {node, loading: null}
  const requests = Array.from(missing, group => {
    // WebKit can fetch the same module twice for simultaneous imports.
    const existing = pending.get(group)
    if (existing) return existing
    const request = fonts[group]()
      .then(module => {
        loaded.set(group, module.default)
      })
      .finally(() => pending.delete(group))
    pending.set(group, request)
    return request
  })
  return {node, loading: Promise.all(requests)}
}
