import type {Element, Root} from 'hast'
import {COMMUNITY_BODY_MAX_BYTES} from '@slug/contract'
import {unified} from 'unified'
import parse from 'rehype-parse'
import sanitize, {defaultSchema} from 'rehype-sanitize'
import stringify from 'rehype-stringify'

const prefix = 'article-'
const iconParents = new Set(['anchor', 'markdown-alert-title', 'mermaid-diagram-light', 'mermaid-diagram-dark'])
const shapes = ['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan']
type Schema = NonNullable<Parameters<typeof sanitize>[0]>
const geometry: NonNullable<Schema['attributes']>[string] = [
  'transform',
  'd',
  'points',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'dx',
  'dy',
  'r',
  'rx',
  'ry',
  'cx',
  'cy',
  'width',
  'height',
  ['strokeWidth', /^[.\d]+$/],
  ['strokeDashArray', /^[.\d, ]+$/],
  ['strokeLineCap', 'butt', 'round', 'square'],
  ['textAnchor', 'start', 'middle', 'end'],
  ['fontSize', /^[.\d]+(?:px|em)?$/],
  ['fill', /^(?:[a-z]+|#[a-f0-9]{3,8}|var\(--bgColor-muted\))$/i],
  ['stroke', /^(?:[a-z]+|#[a-f0-9]{3,8})$/i],
]

// The publisher controls the entire file, including markup normally generated
// by Slug's trusted build steps. Only allow the static features we render here.
const schema: Schema = {
  ...defaultSchema,
  clobberPrefix: prefix,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    'figure',
    'figcaption',
    'mark',
    'abbr',
    'mjx-container',
    'svg',
    ...shapes,
  ],
  strip: ['script', 'style', 'form', 'iframe', 'template', 'object', 'math', 'noscript', 'textarea', 'title'],
  attributes: {
    '*': ['id', 'title', 'lang', ['dir', 'auto', 'ltr', 'rtl']],
    a: [
      'href',
      'ariaLabel',
      'ariaDescribedBy',
      ['className', 'anchor', 'data-footnote-backref'],
      ['rel', 'noreferrer', 'ugc'],
    ],
    img: ['src', 'alt', 'width', 'height', ['loading', 'lazy']],
    span: [['className', /^pl-[a-z0-9-]+$/]],
    code: [['className', /^language-[\w+-]+$/, 'notranslate']],
    input: ['checked'], // defaultSchema.required forces disabled checkboxes.
    details: ['open'],
    th: ['align', 'colSpan', 'rowSpan'],
    td: ['align', 'colSpan', 'rowSpan'],
    section: [['className', 'footnotes']],
    h2: [['className', 'sr-only']],
    ol: ['start', ['className', 'contains-task-list']],
    ul: [['className', 'contains-task-list']],
    li: [['className', 'task-list-item']],
    p: [['className', 'markdown-alert-title']],
    div: [
      [
        'className',
        /^markdown-alert(?:-(?:note|important|warning|caution|tip))?$/,
        /^mermaid-diagram-(?:viewport|stage|light|dark)$/,
      ],
    ],
    figure: [['className', 'mermaid-diagram']],
    'mjx-container': [
      ['className', 'MathJax'],
      ['display', 'true'],
    ],
    svg: [
      'viewBox',
      'width',
      'height',
      'ariaLabel',
      'ariaHidden',
      ['role', 'img'],
      ['className', 'octicon', 'octicon-link'],
    ],
    ...Object.fromEntries(shapes.map(tag => [tag, geometry])),
  },
  protocols: {href: ['https', 'http', 'mailto'], src: ['https']},
}
const processor = unified().use(parse, {fragment: true}).use(sanitize, schema).use(stringify)

function destination(raw: unknown, article: URL, image: boolean) {
  if (typeof raw !== 'string' || !raw.trim()) return
  let url: URL
  try {
    url = new URL(raw, article)
  } catch {
    return
  }
  if (url.username || url.password) return
  if (!image && url.hash && url.href.slice(0, -url.hash.length) === article.href) {
    return '#' + prefix + url.hash.slice(1)
  }
  if (url.protocol === 'https:' || (!image && ['http:', 'mailto:'].includes(url.protocol))) return url.href
}

// Restrict the compiler's SVG output to static geometry. Never carry over
// foreignObject, styles, links, animation, or live <use> references. MathJax
// reuses letter outlines, so substitute paths scoped to this formula.
function prepareSvg(svg: Element, budget: {remaining: number}) {
  const paths = new Map<string, string>()
  for (const defs of svg.children) {
    if (defs.type !== 'element' || defs.tagName !== 'defs') continue
    for (const path of defs.children) {
      if (path.type !== 'element' || path.tagName !== 'path') continue
      const {id, d} = path.properties
      if (typeof id === 'string' && typeof d === 'string') paths.set('#' + id, d)
    }
  }
  function flatten(parent: Element) {
    parent.children = parent.children.filter(node => {
      if (node.type !== 'element') return node.type === 'text'
      const props = node.properties
      if (node.tagName === 'use') {
        const d = paths.get(String(props.xLinkHref ?? props.href))
        if (!d) return false
        budget.remaining -= d.length
        if (budget.remaining < 0) throw new Error('Article contains too many repeated SVG paths.')
        node.tagName = 'path'
        node.properties = {d, transform: props.transform}
        node.children = []
        return true
      }
      if (!shapes.includes(node.tagName)) return false
      // Mermaid's theme variables come from publisher styles. Use the
      // reader's theme instead, including in light and dark diagram pairs.
      if (typeof props.fill === 'string' && props.fill.startsWith('var('))
        props.fill = /^var\(--_(?:mb|bg|feb)\)$/.test(props.fill) ? 'var(--bgColor-muted)' : 'currentColor'
      if (typeof props.stroke === 'string' && props.stroke.startsWith('var(')) props.stroke = 'currentColor'
      flatten(node)
      return true
    })
  }
  flatten(svg)
}

export async function sanitizeArticle(
  html: string,
  canonicalUrl: string,
  images?: ReadonlyMap<string, string>,
): Promise<string> {
  const article = new URL(canonicalUrl)
  const tree = processor.parse(html)
  const budget = {remaining: COMMUNITY_BODY_MAX_BYTES}
  function prepare(parent: Root | Element) {
    parent.children = parent.children.filter(node => {
      if (node.type !== 'element') return node.type === 'text'
      const {tagName, properties} = node
      if (tagName === 'svg') {
        if (parent.type !== 'element') return false
        const classes = parent.properties.className
        const generated =
          parent.tagName === 'mjx-container' ||
          (Array.isArray(classes) && classes.some(name => iconParents.has(String(name))))
        if (!generated) return false
        prepareSvg(node, budget)
        return true
      }
      if (shapes.includes(tagName)) return false
      if (tagName === 'a') {
        const href = destination(properties.href, article, false)
        properties.href = href
        properties.rel = href && !href.startsWith('#') ? ['ugc', 'noreferrer'] : undefined
      }
      if (tagName === 'img') {
        const src = destination(properties.src, article, true)
        properties.src = src && (images?.get(src.split(/[?#]/, 1)[0]) ?? src)
      }
      prepare(node)
      return true
    })
  }
  prepare(tree)
  return processor.stringify(await processor.run(tree))
}
