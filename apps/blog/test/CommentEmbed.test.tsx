import {render, screen} from '@solidjs/testing-library'
import {flush} from 'solid-js'
import {expect, it, vi} from 'vitest'
import {CommentEmbed} from '../solid/CommentEmbed'
import {LanguageProvider} from '../solid/Language'

it('accepts messages only from the paired frame and stops listening after unmount', () => {
  const media = new EventTarget()
  vi.stubGlobal('matchMedia', () => media)
  const origin = 'https://comments.example.org'
  const onError = vi.fn()
  const {unmount} = render(() => (
    <LanguageProvider siteLang="en" basePath="/journal">
      <CommentEmbed
        origin={origin}
        owner="octo"
        repo="journal"
        article="/posts/a"
        title="A"
        description=""
        onError={onError}
      />
    </LanguageProvider>
  ))
  flush()
  const frame = screen.getByTitle<HTMLIFrameElement>('Comments')
  const source = frame.contentWindow
  const fallback = screen.getByRole('link')
  function dispatch(data: unknown, from = origin, sender = source) {
    window.dispatchEvent(new MessageEvent('message', {source: sender, origin: from, data}))
    flush()
  }

  const resize = {v: 1, type: 'resize', height: 517}
  dispatch(resize, 'https://other.example.org')
  dispatch(resize, origin, window)
  dispatch({...resize, v: 2})
  expect(fallback).toBeVisible()
  expect(frame.style.getPropertyValue('--comment-frame-height')).toBe('320px')
  dispatch(resize)
  expect(fallback).not.toBeVisible()
  expect(frame.style.getPropertyValue('--comment-frame-height')).toBe('517px')

  const error = {v: 1, type: 'error', message: 'Thread unavailable'}
  dispatch(error)
  expect(onError).toHaveBeenCalledWith(error.message)
  unmount()
  dispatch(error)
  expect(onError).toHaveBeenCalledOnce()
})
