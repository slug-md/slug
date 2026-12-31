// Only these fields cross the client boundary. Keep parent and pager references on the server.
export interface TreeLink {
  title: string
  href: string
}

export interface MenuItem extends TreeLink {
  children?: MenuItem[]
}

export interface TreeData {
  menu: MenuItem
  pageCount: number
  folders: {value: string; label: string; count: number}[]
  current: TreeLink
  ancestors: TreeLink[]
  children: TreeLink[]
  previous?: TreeLink
  next?: TreeLink
}
