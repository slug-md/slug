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
type IconProps = {class?: string} & ({name: string; size?: number} | {svg: string})

export function Icon(props: IconProps) {
  function svg() {
    if ('svg' in props) return props.svg
    const size = String(props.size ?? 16)
    return icons
      .get(props.name)
      ?.replace('width="16"', 'width="' + size + '"')
      .replace('height="16"', 'height="' + size + '"')
  }
  return (
    <span
      class={props.class}
      aria-hidden="true"
      style={
        'svg' in props ? undefined : {display: 'inline-flex', fill: 'currentColor', 'vertical-align': 'text-bottom'}
      }
      // oxlint-disable-next-line solid/no-innerhtml -- Only Octicons from Vite or the publication compiler.
      innerHTML={svg() ?? ''}
    />
  )
}
