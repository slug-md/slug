// Vite resolves just these individual SVGs. Never ship the full Octicon catalog.
const files = import.meta.glob<string>(
  '/node_modules/@primer/octicons/build/svg/{arrow-left,arrow-right,chevron-left,chevron-right,file-directory,organization,location,link,mail,book,calendar,check,clock,file,flame,globe,hash,law,link-external,log,mark-github,pencil,repo,repo-forked,search,smiley,star,triangle-down,x}-16.svg',
  {eager: true, query: '?raw', import: 'default'},
)
const icons = new Map(
  Object.entries(files).map(([file, markup]) => {
    const name = file.split('/').pop()!.slice(0, -7)
    return [name, markup.replace('<svg ', '<svg class="octicon octicon-' + name + '" ')]
  }),
)
export function Icon(props: {name: string; size?: number; class?: string}) {
  const size = () => String(props.size ?? 16)
  const svg = () =>
    icons
      .get(props.name)
      ?.replace('width="16"', 'width="' + size() + '"')
      .replace('height="16"', 'height="' + size() + '"')
  return (
    <span
      class={props.class}
      aria-hidden="true"
      style={{display: 'inline-flex', fill: 'currentColor', 'vertical-align': 'text-bottom'}}
      innerHTML={svg() ?? ''}
    />
  )
}
