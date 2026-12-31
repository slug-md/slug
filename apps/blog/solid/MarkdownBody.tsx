// The publication compiler sanitizes Markdown before the renderer sees it.
export function MarkdownBody(props: {html: string; class?: string; lang?: string}) {
  // oxlint-disable-next-line solid/no-innerhtml -- Keep the compiler's sanitized HTML intact across hydration.
  return <div class={['markdown-body', props.class]} lang={props.lang} innerHTML={props.html} />
}
