import {expect, it} from 'vitest'
import {defaultFilters, filterListing, listingEntry, type ListingEntry} from '../src/lib/listing-search'
import {rankedSections, textFragment} from '../src/lib/search'

it('links to matched words, including Unicode and reserved text fragment characters', () => {
  expect(textFragment('First <mark>next-gen</mark> <mark>tools.</mark>')).toBe(':~:text=next%2Dgen%20tools')
  expect(textFragment('<mark>猫,100%&dogs</mark>')).toBe(':~:text=%E7%8C%AB%2C100%25%26dogs')
  expect(textFragment('Note. On <mark>Saturday</mark> I start')).toBe(':~:text=On-,Saturday,-I%20start')
  expect(textFragment('Previous block. <mark>Saturday</mark>')).toBe(':~:text=Saturday')
  expect(textFragment('A metadata-only match')).toBe('')
  expect(textFragment('<mark>...</mark>')).toBe('')
})

it('uses nearby words to disambiguate a repeated phrase without crossing blocks', () => {
  const excerpt = 'Save the <mark>longest</mark> <mark>piece</mark> until next week.'
  const content = 'The longest piece ends here. Save the longest piece until next week.'
  expect(textFragment(excerpt, content)).toBe(':~:text=Save%20the-,longest%20piece,-until%20next')
  expect(textFragment('Note. <mark>Otherwise</mark> the short ones always win.')).toBe(':~:text=Otherwise,-the%20short')
  expect(textFragment('First <mark>piece.</mark> <mark>Next</mark> block.')).toBe(':~:text=First-,piece')
  expect(textFragment('在 <mark>猫</mark> 里')).toBe(':~:text=%E5%9C%A8-,%E7%8C%AB,-%E9%87%8C')
})

it('prefers a literal phrase to stems, scattered words, and earlier hits in the same section', () => {
  const sections = [
    {title: 'Intro', url: '/post', excerpt: 'The <mark>longest</mark> of these <mark>pieces.</mark>'},
    {title: 'First', url: '/post#first', excerpt: 'My <mark>longest</mark> <mark>pieces.</mark>'},
    {
      title: 'Last',
      url: '/post#last',
      excerpt: 'Other <mark>pieces.</mark> The <mark>longest</mark> <mark>piece.</mark>',
    },
  ]
  const ranked = rankedSections(sections, 'LONGEST   piece')
  expect(ranked.map(hit => hit.match.url)).toEqual(['/post#last', '/post#first', '/post'])
  const {match} = ranked[0]
  expect(match.excerpt).toBe('Other pieces. The <mark>longest</mark> <mark>piece.</mark>')
  expect(textFragment(match.excerpt)).toBe(':~:text=longest%20piece')
  expect(rankedSections(sections, '"longest piece"')[0].match).toEqual(match)
})

it('ranks sections by distinct terms and proximity and keeps document order for ties', () => {
  const sections = [
    {title: 'A', url: '/test#a', excerpt: '<mark>One</mark> with <mark>one</mark> again.'},
    {title: 'B', url: '/test#b', excerpt: '<mark>Two</mark> and <mark>one</mark>.'},
    {title: 'C', url: '/test#c', excerpt: '<mark>Two</mark> <mark>one.</mark>'},
  ]
  expect(rankedSections(sections, 'one two').map(hit => hit.match.title)).toEqual(['C', 'B', 'A'])
  expect(rankedSections(sections, 'one')[0].match.title).toBe('A')
  expect(rankedSections([], 'metadata')).toEqual([])
})

it('keeps the original order for ties and puts projects missing repository data last', () => {
  const items: ListingEntry[] = [
    listingEntry({title: 'Notes', href: '/notes/'}),
    {title: 'Tool 10', text: 'tool 10', updated: 5, stars: 0},
    listingEntry({title: 'Blog', href: 'https://example.com'}),
    {title: 'Tool 2', text: 'tool 2', updated: 6, stars: 4},
    {title: 'Tool 1', text: 'tool 1', updated: 6, stars: 0},
  ]
  const titles = (sort: string) => filterListing(items, {...defaultFilters, sort}, 'en').results.map(item => item.title)
  expect(titles('name')).toEqual(['Blog', 'Notes', 'Tool 1', 'Tool 2', 'Tool 10'])
  expect(titles('stars')).toEqual(['Tool 2', 'Tool 10', 'Tool 1', 'Notes', 'Blog'])
  expect(titles('updated')).toEqual(['Tool 2', 'Tool 1', 'Tool 10', 'Notes', 'Blog'])
  expect(titles('')).toEqual(['Notes', 'Tool 10', 'Blog', 'Tool 2', 'Tool 1'])
})

it('uses the site-local publication year and matches terms across post metadata', () => {
  const entry = listingEntry({
    title: 'Café',
    stem: '100%',
    description: 'A reading list',
    author: 'Octo',
    tags: ['Books'],
    publishedAt: '2025-12-31T22:00:00Z',
    publishedLocalDate: '2026-01-01',
    modifiedAt: '2026-01-03T12:00:00Z',
  })
  const filters = {...defaultFilters, query: 'CAFE\u0301 reading Octo 100% books', year: '2026'}
  expect(filterListing([entry], filters).results).toEqual([entry])
  expect(filterListing([entry], {...filters, year: '2025'}).results).toEqual([])
  expect(filterListing([entry], {...filters, tag: 'Book'}).results).toEqual([])
})

it('matches a single tag across rows with different sets of tags', () => {
  const items: ListingEntry[] = [
    {title: 'One', text: 'one', tags: ['Notes']},
    {title: 'Two', text: 'two', tags: ['Notes', 'Reading']},
    {title: 'Three', text: 'three', tags: ['Reading']},
    {title: 'Four', text: 'four'},
  ]
  expect(filterListing(items, {...defaultFilters, tag: 'Notes'}).results).toEqual(items.slice(0, 2))
  expect(filterListing(items, {...defaultFilters, tag: 'Reading'}).results).toEqual(items.slice(1, 3))
  expect(filterListing(items, {...defaultFilters, tag: 'Reading', query: 'two'}).results).toEqual([items[1]])
  expect(filterListing(items, defaultFilters).results).toEqual(items)
})

it('counts each matching article once per tag and keeps the query and other filters', () => {
  const items: ListingEntry[] = [
    {title: 'A', text: 'train', year: '2026', tags: ['Books', 'Books', 'Reading']},
    {title: 'B', text: 'train', year: '2026', tags: ['Reading']},
    {title: 'C', text: 'train', year: '2025', tags: ['Books']},
    {title: 'D', text: 'train', year: '2026'},
    {title: 'E', text: 'plane', year: '2026', tags: ['Books']},
  ]
  const {counts, results} = filterListing(items, {...defaultFilters, query: 'TRAIN', year: '2026', tag: 'Books'})
  expect(results).toEqual([items[0]])
  expect(Object.fromEntries(counts.tag)).toEqual({'': 3, Books: 1, Reading: 2})
  expect(Object.fromEntries(counts.year)).toEqual({'': 2, '2025': 1, '2026': 1})
})

it('counts overlapping project types and keeps alternatives when a combination has no matches', () => {
  const items: ListingEntry[] = [
    {title: 'A', text: 'a', types: ['repositories', 'pages', 'demo'], language: 'Rust'},
    {title: 'B', text: 'b', types: ['repositories', 'forks'], language: 'Go'},
    {title: 'C', text: 'c', types: ['external']},
  ]
  const {counts, results} = filterListing(items, {...defaultFilters, type: 'forks', language: 'Rust'})
  expect(results).toEqual([])
  expect(Object.fromEntries(counts.type)).toEqual({'': 1, repositories: 1, pages: 1, demo: 1})
  expect(Object.fromEntries(counts.language)).toEqual({'': 1, Go: 1})
  expect(filterListing(items, defaultFilters).counts.language.get('')).toBe(3)
})
