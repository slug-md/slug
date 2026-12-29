export const PAGE_SIZE = 25
export const PAGINATION_PREFIX = '__slug_pages'

// Use the decoded section for filenames and the encoded segment for URLs.
export function pageDirectory(section?: string) {
  return PAGINATION_PREFIX + (section ? '/section/' + section : '/home')
}

export function pageSlice<T>(items: T[], page: number) {
  return items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
}
