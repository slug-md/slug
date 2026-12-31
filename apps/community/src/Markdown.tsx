import {createMemo} from 'solid-js'
import {unified} from 'unified'
import parse from 'remark-parse'
import gfm from 'remark-gfm'
import rehype from 'remark-rehype'
import sanitize from 'rehype-sanitize'
import stringify from 'rehype-stringify'

// Raw HTML is disabled. Sanitize generated links and markup in both preview
// and published content using the same GitHub-compatible allowlist.
const markdown = unified().use(parse).use(gfm).use(rehype).use(sanitize).use(stringify)

export function Markdown(props: {text: string}) {
  const html = createMemo(() => String(markdown.processSync(props.text)))
  // oxlint-disable-next-line solid/no-innerhtml -- The Markdown pipeline above applies rehype-sanitize.
  return <div class="markdown-body" innerHTML={html()} />
}
