import type {PageRecord, PublicationModel} from '../src/build/types'
import type {TreeData} from '../src/lib/tree'
import {treeNavigation, type TreeItem} from '../src/lib/tree-navigation'

function link({title, href}: TreeItem) {
  return {title, href}
}

// Keep the build-time navigation graph and ordering out of the browser bundle.
// Parent pointers and sibling references are cyclic, so only send link data.
export function treeData(model: PublicationModel, page: PageRecord): TreeData {
  const {current, trail} = treeNavigation(model, page)
  const root = trail[0]!
  return {
    menu: root.menu,
    pageCount: root.pageCount,
    folders: root.children
      .filter(item => item.href.endsWith('/'))
      .map(item => ({value: item.href, label: item.title, count: item.pageCount})),
    current: link(current),
    ancestors: trail.slice(0, -1).map(link),
    children: current.children.map(link),
    previous: current.previous && link(current.previous),
    next: current.next && link(current.next),
  }
}
