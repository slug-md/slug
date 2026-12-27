import type {PageRecord, PublicationModel} from '../build/types'

// Only these fields cross the client boundary. Keep parent and pager references on the server.
export interface MenuItem {
  title: string
  href: string
  children?: MenuItem[]
}

export interface TreeItem {
  menu: MenuItem
  title: string
  href: string
  pageCount: number
  parent?: TreeItem
  children: TreeItem[]
  previous?: TreeItem
  next?: TreeItem
}

interface Node extends TreeItem {
  name: string
  order?: number
  generated?: boolean
  children: Node[]
}

function compare(a: Node, b: Node) {
  // UTF-8 byte order preserves Unicode code point order.
  return (
    (a.order ?? Infinity) - (b.order ?? Infinity) ||
    Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)) ||
    (a.href < b.href ? -1 : a.href > b.href ? 1 : 0)
  )
}

// Build once per publication. Only links and labels are rendered into the sidebar.
function buildTree(model: PublicationModel) {
  const items = new Map<string, Node>()
  const roots: Node[] = []
  for (const page of model.pages) {
    if (!page.tree) continue
    const {directory, order} = page.tree
    const name = page.stem === 'index' ? directory.split('/').at(-1)! : page.filename.slice(0, -3).normalize('NFC')
    const href = page.encodedPath.slice(model.site.encodedBasePath.length)
    items.set(page.encodedPath, {
      menu: {title: page.title, href},
      name,
      order,
      generated: page.generated,
      pageCount: 1,
      children: [],
      title: page.title,
      href,
    })
  }
  for (const [path, item] of items) {
    const parentPath = path.slice(0, path.lastIndexOf('/', path.length - 2) + 1)
    const parent = items.get(parentPath)
    if (parent) {
      item.parent = parent
      parent.children.push(item)
    } else roots.push(item)
  }
  for (const root of roots) {
    const sequence: Node[] = []
    function visit(item: Node) {
      sequence.push(item)
      // Folder indexes, including generated ones, are searchable pages too.
      for (const child of item.children.sort(compare)) {
        visit(child)
        item.pageCount += child.pageCount
      }
      if (item.children.length) item.menu.children = item.children.map(child => child.menu)
    }
    visit(root)
    let previous: Node | undefined
    for (const item of sequence) {
      item.previous = previous
      if (!item.generated) previous = item
    }
    let next: Node | undefined
    for (const item of sequence.reverse()) {
      item.next = next
      if (!item.generated) next = item
    }
  }
  return items
}

const cache = new WeakMap<PublicationModel, Map<string, Node>>()
export function treeNavigation(model: PublicationModel, page: PageRecord) {
  let items = cache.get(model)
  if (!items) {
    items = buildTree(model)
    cache.set(model, items)
  }
  const current: TreeItem = items.get(page.encodedPath)!
  const trail = [current]
  for (let parent = current.parent; parent; parent = parent.parent) trail.unshift(parent)
  return {current, trail}
}
