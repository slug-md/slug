import {readdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, join} from 'node:path'
import type {SVGCharMap} from 'mathjax-full/js/output/svg/FontData.js'
import {normalizePath, type Plugin} from 'vite'

// Keep common formula paths with the engine. These ranges affect only when
// a glyph loads. Every character keeps MathJax's original metrics and outline.
function commonGlyph(variant: string, n: number) {
  if (['smallop', 'largeop', 'tex-size3', 'tex-size4'].includes(variant)) return true
  return (
    variant === 'normal' &&
    (n < 0x100 ||
      (n >= 0x370 && n <= 0x3ff) || // Greek
      'ℂℍℕℙℚℝℤℓℏ'.includes(String.fromCodePoint(n)) ||
      (n >= 0x2190 && n <= 0x22ff) || // Arrows and operators
      (n >= 0x1d400 && n <= 0x1d467) || // Math bold and italic Latin
      (n >= 0x1d6e2 && n <= 0x1d71b)) // Math italic Greek
  )
}

export function mathFonts(): Plugin {
  const require = createRequire(import.meta.url)
  const dir = dirname(require.resolve('mathjax-full/js/output/svg/fonts/tex/normal.js'))
  const helper = normalizePath(join(import.meta.dirname, 'src/mathGlyphs.ts'))
  const modules = new Map<string, string>()
  const loaders: string[] = []
  const virtualId = 'virtual:slug-math-paths'

  // Read the installed TeX font tables at build time instead of parsing
  // MathJax's source or maintaining a second copy of the font data.
  for (const file of readdirSync(dir)
    .filter(name => name.endsWith('.js'))
    .sort()) {
    const id = join(dir, file)
    const entries = Object.entries(require(id) as Record<string, SVGCharMap>)
    if (entries.length !== 1) throw new Error(`Unexpected MathJax SVG font exports in ${file}`)
    const [[name, table]] = entries
    const chars = structuredClone(table)
    const variant = file.slice(0, -3)
    const groups: Record<string, number[]> = {}
    for (const [code, glyph] of Object.entries(chars)) {
      const n = Number(code)
      const options = glyph[3]
      if (!options?.p || commonGlyph(variant, n)) continue
      // MathJax stores several alphabets in the normal table. Give each
      // Unicode page of mathematical alphanumeric symbols its own chunk.
      const group = variant === 'normal' && n >= 0x1d400 ? 'alphabet-' + (n >> 8).toString(16) : variant
      ;(groups[group] ??= []).push(n)
      delete options.p
    }
    if (!Object.keys(groups).length) continue
    for (const [group, codes] of Object.entries(groups)) {
      const specifier = virtualId + '-' + group
      const paths = codes.map(code => table[code][3]!.p)
      modules.set('\0' + specifier, 'export default ' + JSON.stringify(paths))
      loaders.push(`${JSON.stringify(group)}: () => import(${JSON.stringify(specifier)})`)
    }
    modules.set(
      normalizePath(id),
      [
        `import {deferPaths} from ${JSON.stringify(helper)}`,
        `export const ${name} = deferPaths(${JSON.stringify(chars)}, ${JSON.stringify(groups)})`,
      ].join('\n'),
    )
  }

  modules.set('\0' + virtualId, 'export default {' + loaders.join(',') + '}')

  return {
    name: 'slug-math-fonts',
    enforce: 'pre',
    // Both clients need the browser version constant. MathJax otherwise
    // tries to read package.json through Node's require at runtime.
    config() {
      return {define: {PACKAGE_VERSION: JSON.stringify(require('mathjax-full/package.json').version)}}
    },
    resolveId(id) {
      if (modules.has('\0' + id)) return '\0' + id
    },
    load(id) {
      return modules.get(id)
    },
  }
}
