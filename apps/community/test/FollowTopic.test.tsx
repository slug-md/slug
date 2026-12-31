import {fireEvent, render, screen} from '@solidjs/testing-library'
import {flush} from 'solid-js'
import {expect, it, vi} from 'vitest'
import {FollowTopic} from '../src/FollowButton'

it('keeps a failed follow retryable and announces the confirmed change', async () => {
  const topic = {topic: 'solid', count: 2, latest: null, following: false}
  const changed = vi.fn()
  const save = vi
    .fn()
    .mockResolvedValueOnce(Response.json({error: 'Please retry'}, {status: 503}))
    .mockResolvedValueOnce(Response.json({following: true}))
  vi.stubGlobal('fetch', save)
  render(() => <FollowTopic item={topic} onChange={changed} />)
  flush()
  const follow = screen.getByRole('button', {name: 'Follow #solid'})
  fireEvent.click(follow)
  flush()
  expect(follow).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(follow)
  expect(save).toHaveBeenCalledOnce()
  expect(await screen.findByRole('alert')).toHaveTextContent('Please retry')
  expect(changed).not.toHaveBeenCalled()
  fireEvent.click(follow)
  expect(await screen.findByRole('button', {name: 'Unfollow #solid'})).toBe(follow)
  expect(changed).toHaveBeenCalledWith(true)
  expect(screen.getByRole('status')).toHaveTextContent('You now follow #solid.')
  expect(screen.queryByRole('alert')).toBeNull()
})
