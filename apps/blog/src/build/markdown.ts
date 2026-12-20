import { createStarryNight, common } from '@wooorm/starry-night'
import type { Element, ElementContent, Root as HastRoot } from 'hast'
import { toString as hastToString } from 'hast-util-to-string'
import { h } from 'hastscript'
import type { Code, Heading, Root as MdastRoot } from 'mdast'
import rehypeAutolinkHeadings from 'rehype-autolink-headings'
import rehypeExternalLinks from 'rehype-external-links'
import rehypeGithubAlert from 'rehype-github-alert'
import rehypeGithubColor from 'rehype-github-color'
import rehypeGithubDir from 'rehype-github-dir'
import rehypeGithubNoTranslate from 'rehype-github-notranslate'
import rehypeInferReadingTimeMeta from 'rehype-infer-reading-time-meta'
import rehypeMathjax from 'rehype-mathjax'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import rehypeStringify from 'rehype-stringify'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGemoji from 'remark-gemoji'
import remarkGfm from 'remark-gfm'
import remarkGithub from 'remark-github'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import type { VFile } from 'vfile'
import {
  BUNDLE_ASSETS_PREFIX,
  rehypeResolveGitHubAssets,
  rehypeResolveLocalAssets,
  type ResolveGitHubAssetsOptions,
} from './assets'
import { deriveProseDescription } from './description'
import type { LazyMermaidRenderer, RenderedMermaidPair } from './mermaid'
import type { BuildDiagnostic, TocEntry } from './types'
import { recordVFileDiagnostic, vfileMessagesToBuildDiagnostics, type MermaidBlockRef } from './vfile'

type StarryNight = Awaited<ReturnType<typeof createStarryNight>>

let starryNightPromise: Promise<StarryNight> | null = null

function getStarryNight(): Promise<StarryNight> {
  if (!starryNightPromise) {
    starryNightPromise = createStarryNight(common)
  }
  return starryNightPromise
}

export function humanizeStemForDisplayTitle(stem: string): string {
  // Strip leading YYYY-MM-DD- date prefix ONLY for inferred display titles
  const withoutDatePrefix = stem.replace(/^\d{4}-\d{2}-\d{2}-/, '')
  const base = withoutDatePrefix.length > 0 ? withoutDatePrefix : stem
  return base.replace(/[-_]+/g, ' ').trim() || stem
}

function extractMdastText(node: Heading): string {
  const parts: string[] = []
  visit(node, (child) => {
    if ((child.type === 'text' || child.type === 'inlineCode') && 'value' in child && typeof child.value === 'string') {
      parts.push(child.value)
    }
  })
  return parts.join('').replace(/\s+/g, ' ').trim()
}

type SanitizeSchema = NonNullable<Parameters<typeof rehypeSanitize>[0]>

function buildSanitizeSchema(): SanitizeSchema {
  return {
    ...defaultSchema,
    clobberPrefix: '',
    tagNames: [
      ...(defaultSchema.tagNames ?? []),
      'details',
      'summary',
      'mark',
      'abbr',
      'kbd',
      'ins',
      'del',
      'sub',
      'sup',
      'figure',
      'figcaption',
      'picture',
      'source',
    ],
    attributes: {
      ...(defaultSchema.attributes ?? {}),
      code: [...(defaultSchema.attributes?.code ?? []), ['className', /^language-/, 'math-inline', 'math-display']],
      pre: [...(defaultSchema.attributes?.pre ?? []), ['className']],
      span: [...(defaultSchema.attributes?.span ?? []), ['className', 'math-inline', 'math-display']],
      div: [
        ...(defaultSchema.attributes?.div ?? []),
        ['className', 'math', 'math-display'],
        'dataMermaidIndex',
      ],
      img: [...(defaultSchema.attributes?.img ?? []), 'srcSet', 'width', 'height', 'loading', 'decoding', 'alt', 'title'],
      source: ['src', 'srcSet', 'media', 'type'],
      a: [...(defaultSchema.attributes?.a ?? []), 'target', 'rel', 'download'],
      input: [...(defaultSchema.attributes?.input ?? []), ['type', 'checkbox'], 'checked', 'disabled'],
      abbr: ['title'],
      details: ['open'],
    },
    protocols: {
      ...(defaultSchema.protocols ?? {}),
      href: ['http', 'https', 'mailto'],
      src: ['http', 'https'],
    },
  }
}

const SANITIZE_SCHEMA: SanitizeSchema = buildSanitizeSchema()

// Heading anchor link icon matching GitHub's `.octicon.octicon-link`
const HEADING_LINK_ICON = h(
  'svg',
  {
    className: ['octicon', 'octicon-link'],
    viewBox: '0 0 16 16',
    version: '1.1',
    width: '16',
    height: '16',
    ariaHidden: 'true',
  },
  [
    h('path', {
      d: 'm7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z',
    }),
  ],
)

function remarkExtractMetaAndMermaid(options: { insertMissingH1: boolean }) {
  return (tree: MdastRoot, file: VFile) => {
    const frontMatter = file.data.frontMatter
    const stem = file.data.stem ?? ''

    // 1. Find first H1 if any
    let firstH1Text: string | null = null
    visit(tree, 'heading', (node: Heading, _index, parent) => {
      if (parent === tree && node.depth === 1 && firstH1Text === null) {
        const text = extractMdastText(node)
        if (text.length > 0) {
          firstH1Text = text
        }
      }
    })

    const resolvedTitle = frontMatter?.title ?? firstH1Text ?? file.data.fallbackTitle ?? humanizeStemForDisplayTitle(stem)
    file.data.title = resolvedTitle
    file.data.headingOnly = tree.children.every(node=>node.type==='yaml'||(node.type==='heading'&&node.depth===1))

    // 2. Derive prose description BEFORE synthetic H1 insertion and BEFORE replacing Mermaid blocks
    file.data.description = frontMatter?.description || deriveProseDescription(tree, resolvedTitle)

    // 3. Extract fenced Mermaid blocks into placeholders (recording source positions on `file.data`)
    const mermaidBlocks: MermaidBlockRef[] = []
    visit(tree, 'code', (node: Code, index, parent) => {
      if (!parent || index === undefined) return
      if ((node.lang ?? '').trim().toLowerCase() !== 'mermaid') return
      const blockIndex = mermaidBlocks.length
      mermaidBlocks.push({
        index: blockIndex,
        value: node.value,
        position: node.position,
      })
      parent.children[index] = {
        type: 'paragraph',
        data: {
          hName: 'div',
          hProperties: {
            dataMermaidIndex: String(blockIndex),
          },
        },
        position: node.position,
        children: [],
      }
    })
    file.data.mermaidBlocks = mermaidBlocks

    // 4. Insert an H1 when the body lacks one (keeping any leading `yaml` frontmatter node at index 0)
    if (options.insertMissingH1 && firstH1Text === null) {
      const syntheticH1: Heading = {
        type: 'heading',
        depth: 1,
        children: [{ type: 'text', value: resolvedTitle }],
      }
      const insertIndex = tree.children[0]?.type === 'yaml' ? 1 : 0
      tree.children.splice(insertIndex, 0, syntheticH1)
    }
  }
}

function rehypeStarryNightHighlight(starryNight: StarryNight) {
  const prefix = 'language-'
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (!parent || index === undefined || node.tagName !== 'pre') return
      const head = node.children[0]
      if (!head || head.type !== 'element' || head.tagName !== 'code') return

      const classes = Array.isArray(head.properties?.className) ? head.properties.className : []
      const langClass = classes.find((c): c is string => typeof c === 'string' && c.startsWith(prefix))
      if (!langClass) return

      const rawLang = langClass.slice(prefix.length)
      if (!rawLang || rawLang === 'math') return

      const scope = starryNight.flagToScope(rawLang)
      if (!scope) {
        // Unknown code language: retain ordinary escaped <pre><code> block cleanly (B6)
        return
      }

      const highlighted = starryNight.highlight(hastToString(head), scope)
      head.children = highlighted.children as ElementContent[]
    })
  }
}

function rehypeInjectMermaid(mermaidRenderer: LazyMermaidRenderer, fallbackInvalidMermaid = false) {
  return async (tree: HastRoot, file: VFile) => {
    const blocks = file.data.mermaidBlocks ?? []
    if (blocks.length === 0) return

    const renderedPairs = new Map<number, RenderedMermaidPair>()
    const failedBlocks = new Map<number, string>()

    for (const block of blocks) {
      try {
        const rendered = await mermaidRenderer.renderLightDark(block.value)
        renderedPairs.set(block.index, rendered)
      } catch (err) {
        if (fallbackInvalidMermaid) {
          failedBlocks.set(block.index, block.value)
        } else {
          recordVFileDiagnostic(file, {
            code: 'INVALID_MERMAID_DIAGRAM',
            field: `mermaid[${block.index}]`,
            message: err instanceof Error ? err.message : String(err),
            place: block.position,
          })
        }
      }
    }

    visit(tree, 'element', (node: Element, index, parent) => {
      if (!parent || index === undefined) return
      const idxRaw = node.properties?.dataMermaidIndex
      if (idxRaw === undefined) return
      const blockIdx = Number(idxRaw)
      const rendered = renderedPairs.get(blockIdx)
      if (!rendered) {
        const fallbackSource = failedBlocks.get(blockIdx)
        if (fallbackSource !== undefined) {
          parent.children[index] = h('pre', [h('code', { className: ['language-mermaid'] }, fallbackSource)])
        }
        return
      }

      const figureNode = h(
        'figure',
        {
          className: ['mermaid-diagram'],
          'data-mermaid-diagram': 'true',
        },
        [
          h('div', { className: ['mermaid-diagram-light'] }, [
            { type: 'raw', value: rendered.lightSvg } as unknown as ElementContent,
          ]),
          h('div', { className: ['mermaid-diagram-dark'] }, [
            { type: 'raw', value: rendered.darkSvg } as unknown as ElementContent,
          ]),
        ],
      )

      parent.children[index] = figureNode
    })
  }
}

function formatReadingTimeLabel(rawMeta: unknown): string {
  if (typeof rawMeta === 'number' && Number.isFinite(rawMeta)) {
    if (rawMeta <= 1) return 'under 1 minute'
    return `${Math.ceil(rawMeta)} min read`
  }
  if (Array.isArray(rawMeta) && rawMeta.length > 0) {
    const upper = Number(rawMeta[rawMeta.length - 1])
    if (Number.isFinite(upper)) {
      if (upper <= 1) return 'under 1 minute'
      return `${Math.ceil(upper)} min read`
    }
  }
  return 'under 1 minute'
}

export interface MarkdownTransformOptions {
  contentDirReal: string
  encodedBasePath: string
  articleRoutes?: ReadonlyMap<string, string>
  pagePaths?: ReadonlySet<string>
  runtimeBasePath?: string
  bundleDirReal?: string
  githubRepository?: string
  remoteGitHubAssets?: ResolveGitHubAssetsOptions
  mermaidRenderer: LazyMermaidRenderer
  insertMissingH1: boolean
  fallbackInvalidMermaid?: boolean
  captureText?: (text: string) => void
}

export interface CompileMarkdownOptions extends MarkdownTransformOptions {
  stem: string
  fallbackTitle?: string
}

function rehypePublicationLinks(options: MarkdownTransformOptions) {
  return (tree: HastRoot, file: VFile) => {
    const source = options.articleRoutes?.get(file.path.normalize('NFC'))
    const pagePaths = options.pagePaths
    if (!source || !pagePaths) return
    const base = new URL(source, 'https://local.invalid')
    const runtime = options.runtimeBasePath ?? options.encodedBasePath
    visit(tree, 'element', (node: Element) => {
      const key = node.tagName === 'a' ? 'href' : 'src'
      const href = node.properties[key]
      if (typeof href !== 'string' || !href || /^(?:#|\/\/|[a-z][a-z0-9+.-]*:)/i.test(href)) return
      let url: URL
      try {
        url = new URL(href, base)
      } catch {
        return
      }
      if (url.origin !== base.origin) return
      let local: string | undefined
      let canonicalPath: string | undefined
      if (options.encodedBasePath && url.pathname === options.encodedBasePath) {
        local = '/'
        canonicalPath = options.encodedBasePath
      } else if (url.pathname.startsWith(options.encodedBasePath + '/')) {
        local = url.pathname.slice(options.encodedBasePath.length)
        canonicalPath = url.pathname.replace(/\/$/, '')
      } else if (options.encodedBasePath && href.startsWith('/')) {
        const prefixed = (options.encodedBasePath + url.pathname).replace(/\/$/, '')
        if (pagePaths.has(prefixed)) {
          local = url.pathname
          canonicalPath = prefixed
        }
      }
      if (local === undefined || canonicalPath === undefined) return
      const page = pagePaths.has(canonicalPath)
      if (!page && !local.startsWith('/assets/') && !local.startsWith(`/${BUNDLE_ASSETS_PREFIX}/`)) return
      if (page && key === 'href') node.properties.dataSlugPage = 'true'
      const targetHref = runtime + local + url.search + url.hash
      if (node.properties[key] !== targetHref) {
        node.properties[key] = targetHref
      }
    })
  }
}

function rehypeExtractToc() {
  return (tree: HastRoot, file: VFile) => {
    const entries: TocEntry[] = []
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'h2' && node.tagName !== 'h3' && node.tagName !== 'h4') return
      const id = typeof node.properties?.id === 'string' ? node.properties.id.trim() : ''
      if (!id) return
      const text = hastToString(node).replace(/\s+/g, ' ').trim()
      if (!text) return
      const depth = Number(node.tagName.slice(1)) as 2 | 3 | 4
      entries.push({ id, text, depth })
    })
    file.data.toc = entries
  }
}

export interface CompiledMarkdownDocument {
  title: string
  description: string
  readingTime: string
  html: string
  assets: string[]
  unresolvedMarkdownLinks: string[]
  toc: TocEntry[]
  diagnostics: BuildDiagnostic[]
}

/**
 * Create the remark → remark-rehype → rehype transformation pipeline up to HAST,
 * kept separate from final HTML stringification so future HAST consumers (e.g. rehype-react)
 * can reuse the exact same transformation stages cleanly.
 */
export async function createMarkdownTransformProcessor(options: MarkdownTransformOptions) {
  const starryNight = await getStarryNight()

  const processor = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkGemoji)

  if (options.githubRepository) {
    processor.use(remarkGithub, { repository: options.githubRepository })
  }

  processor
    .use(remarkExtractMetaAndMermaid, { insertMissingH1: options.insertMissingH1 })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)

  if (options.remoteGitHubAssets) {
    processor.use(rehypeResolveGitHubAssets, options.remoteGitHubAssets)
  } else {
    processor.use(rehypeResolveLocalAssets, {
      articleRoutes: options.articleRoutes,
      pagePaths: options.pagePaths,
      contentDirReal: options.contentDirReal,
      encodedBasePath: options.encodedBasePath,
      bundleDirReal: options.bundleDirReal,
      runtimeBasePath: options.runtimeBasePath,
    })
  }

  processor
    // Sanitize all publisher-authored Markdown & raw HTML BEFORE trusted compiler transforms
    .use(rehypeSanitize, SANITIZE_SCHEMA)
    .use(() => (tree: HastRoot) => {
      // Collect searchable prose before syntax highlighting and SVG rendering.
      if (options.captureText) {
        const parts: string[] = []
        visit(tree, 'text', node => { parts.push(node.value) })
        options.captureText(parts.join(' ').replace(/\s+/g, ' ').trim())
      }
    })
    // Trusted compiler transforms:
    .use(rehypePublicationLinks, options)
    .use(rehypeGithubAlert)
    .use(rehypeSlug)
    .use(rehypeExtractToc)
    .use(rehypeAutolinkHeadings, {
      behavior: 'prepend',
      properties: {
        className: ['anchor'],
        ariaLabel: 'Permalink to section',
      },
      content: HEADING_LINK_ICON,
    })
    .use(rehypeExternalLinks, {
      target: '_blank',
      rel: ['noopener', 'noreferrer'],
    })
    .use(rehypeStarryNightHighlight, starryNight)
    .use(rehypeGithubColor)
    .use(rehypeMathjax)
    .use(rehypeGithubDir)
    .use(rehypeInjectMermaid, options.mermaidRenderer, options.fallbackInvalidMermaid)
    .use(rehypeGithubNoTranslate)
    .use(rehypeInferReadingTimeMeta)

  return processor
}

/**
 * Compile a single `VFile` (with original unstripped Markdown source and validated
 * `file.data.frontMatter`) into a serializable `CompiledMarkdownDocument` in one full parse.
 */
export async function compileMarkdownDocument(
  file: VFile,
  options: CompileMarkdownOptions,
): Promise<CompiledMarkdownDocument> {
  file.data.stem = options.stem
  file.data.fallbackTitle = options.fallbackTitle
  const priorMessageCount = file.messages.length

  const transformProcessor = await createMarkdownTransformProcessor(options)
  const htmlProcessor = transformProcessor.use(rehypeStringify, { allowDangerousHtml: true })

  await htmlProcessor.process(file)

  const readingTime = formatReadingTimeLabel(file.data.meta?.readingTime)
  file.data.readingTime = readingTime

  return {
    title: file.data.title ?? options.fallbackTitle ?? humanizeStemForDisplayTitle(options.stem),
    description: file.data.description ?? '',
    readingTime,
    html: String(file),
    assets: file.data.assets ?? [],
    unresolvedMarkdownLinks: file.data.unresolvedMarkdownLinks ?? [],
    toc: file.data.toc ?? [],
    diagnostics: vfileMessagesToBuildDiagnostics(file, priorMessageCount),
  }
}
