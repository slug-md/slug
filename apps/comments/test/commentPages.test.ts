import {expect, test} from 'vitest'
import {insertPage, readComments} from '../src/commentPages'
import type {Comment, Entry, Thread} from '../src/types'

const end = {hasNextPage: false, endCursor: null}

function entry(id: string): Entry {
  return {id, author: null, createdAt: '', bodyHTML: id, reactionGroups: [], isMinimized: false}
}

function comment(id: string): Comment {
  return {...entry(id), replies: {pageInfo: end, nodes: []}}
}

function thread(nodes: Comment[]): Thread {
  return {id: 'test', url: '', locked: false, comments: {nodes, totalCount: nodes.length, pageInfo: end}}
}

test('refresh keeps a newly expanded reply list and applies edits to the latest five replies', () => {
  const parent = comment('parent')
  const replies = ['1', '2', '3', '4', '5', '6'].map(entry)
  parent.replies = {nodes: replies, totalCount: 6, pageInfo: end}
  const current = readComments(thread([parent]))
  const fresh = comment('parent')
  fresh.replies = {
    nodes: [...replies.slice(1, 5), {...entry('6'), bodyHTML: 'Edited'}],
    totalCount: 6,
    pageInfo: {...end, hasPreviousPage: true},
  }
  const page = readComments(thread([fresh]), current).nodes[0].replies
  expect(page.nodes.map(r => r.bodyHTML)).toEqual(['1', '2', '3', '4', '5', 'Edited'])
  expect(page.pageInfo.hasPreviousPage).toBeFalsy()
})

test('alternating pagination directions and refreshing keep a single gap until the pages overlap', () => {
  const first = thread([comment('1')])
  first.comments.totalCount = 5
  first.comments.pageInfo = {hasNextPage: true, endCursor: 'c1'}
  first.tailComments = {nodes: [comment('5')], pageInfo: {...end, hasPreviousPage: true, startCursor: 'c5'}}
  const front = insertPage(
    readComments(first),
    {nodes: [comment('2')], pageInfo: {hasNextPage: true, endCursor: 'c2'}},
    false,
  )
  const back = insertPage(
    front,
    {nodes: [comment('4')], pageInfo: {...end, hasPreviousPage: true, startCursor: 'c4'}},
    true,
  )
  const refreshed = readComments(first, back)
  expect(refreshed).toMatchObject({split: 2, after: 'c2', before: 'c4'})
  const all = insertPage(
    refreshed,
    {nodes: [comment('3'), comment('4')], pageInfo: {hasNextPage: true, endCursor: 'c4'}},
    false,
  )
  expect(all.nodes.map(c => c.id)).toEqual(['1', '2', '3', '4', '5'])
  expect(all.after).toBeUndefined()
  expect(all.before).toBeUndefined()
})
