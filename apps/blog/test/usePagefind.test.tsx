import {renderHook} from '@solidjs/testing-library'
import {createSignal, flush} from 'solid-js'
import {afterEach, expect, it, vi} from 'vitest'
import {usePagefind} from '../solid/usePagefind'
import {createSearch} from '../src/lib/search'

vi.mock('../src/lib/search', () => ({createSearch: vi.fn()}))

afterEach(() => {
  vi.useRealTimers()
  vi.mocked(createSearch).mockReset()
})

it('aborts stale Pagefind work and ignores a late result even if the loader finishes', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const page = {hits: [], count: 0, filterCounts: {}}
  const first = Promise.withResolvers<typeof page>()
  const load = vi.fn(() => first.promise)
  const [query, setQuery] = createSignal('first')
  vi.mocked(createSearch)
    .mockReturnValueOnce(load)
    .mockReturnValueOnce(async () => page)
  const {result, cleanup} = renderHook(() => usePagefind(() => ({basePath: '/journal', query: query()})))
  await vi.advanceTimersByTimeAsync(120)
  expect(load).toHaveBeenCalledOnce()
  const signal = vi.mocked(createSearch).mock.calls[0][2]
  expect(signal.aborted).toBe(false)
  setQuery('second')
  flush()
  expect(signal.aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(120)
  flush()
  expect(result.response?.request.query).toBe('second')
  first.resolve({...page, count: 5})
  await first.promise
  flush()
  expect(result.response?.request.query).toBe('second')
  expect(result.loading).toBe(false)
  cleanup()
  expect(vi.mocked(createSearch).mock.calls[1][2].aborted).toBe(true)
})

it('cancels the debounce timer if a listing disappears before loading', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  const load = vi.fn()
  vi.mocked(createSearch).mockReturnValue(load)
  const {cleanup} = renderHook(() => usePagefind(() => ({basePath: '', query: 'hello'})))
  expect(createSearch).toHaveBeenCalledOnce()
  cleanup()
  await vi.advanceTimersByTimeAsync(120)
  expect(load).not.toHaveBeenCalled()
})
