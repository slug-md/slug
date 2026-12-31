import {fireEvent, render, screen} from '@solidjs/testing-library'
import {createSignal, flush} from 'solid-js'
import {expect, it, vi} from 'vitest'
import {Button} from '../src/Button'
import styles from '../src/Button.module.css'
import {Reactions} from '../src/Reactions'

it('updates the existing button when its size, variant and width change', () => {
  const [compact, setCompact] = createSignal(false)
  render(() => (
    <Button size={compact() ? 'small' : 'medium'} variant={compact() ? 'danger' : 'primary'} block={!compact()}>
      Remove
    </Button>
  ))
  const button = screen.getByRole('button', {name: 'Remove'})
  expect(button).toHaveClass(styles.primary, styles.block)
  setCompact(true)
  flush()
  expect(button).toBeInTheDocument()
  expect(button).toHaveClass(styles.danger, styles.small)
  expect(button).not.toHaveClass(styles.primary)
  expect(button).not.toHaveClass(styles.block)
})

it('offers ordinary sign-in links to signed-out forum readers', () => {
  const href = '/auth/login?post=123'
  render(() => <Reactions signInUrl={href} canReact={false} upvoteCount={4} onToggleReaction={vi.fn()} />)
  expect(screen.getByRole('link', {name: 'Sign in to upvote (4)'})).toHaveAttribute('href', href)
  expect(screen.getByRole('link', {name: 'Sign in to react'})).toHaveAttribute('href', href)
  expect(screen.queryByRole('button')).toBeNull()
})

it('disables actions in a signed-out iframe without a sign-in link', () => {
  render(() => <Reactions canReact={false} upvoteCount={0} onToggleReaction={vi.fn()} />)
  expect(screen.getByRole('button', {name: 'Upvote (0)'})).toBeDisabled()
  expect(screen.getByRole('button', {name: 'Add reaction'})).toBeDisabled()
})

it('rolls an optimistic reaction back if the parent keeps the last confirmed count', async () => {
  const save = Promise.withResolvers<void>()
  const toggle = vi.fn(() => save.promise)
  render(() => (
    <Reactions
      reactionGroups={[{content: 'HEART', viewerHasReacted: false, reactors: {totalCount: 2}}]}
      canReact
      onToggleReaction={toggle}
    />
  ))
  const heart = screen.getByRole('button', {name: 'Heart (2)'})
  fireEvent.click(heart)
  flush()
  expect(toggle).toHaveBeenCalledWith('HEART', true)
  expect(heart).toHaveAccessibleName('Heart (3)')
  expect(heart).toHaveAttribute('aria-pressed', 'true')
  expect(heart).toBeDisabled()
  save.resolve()
  await save.promise
  flush()
  expect(heart).toHaveAccessibleName('Heart (2)')
  expect(heart).toHaveAttribute('aria-pressed', 'false')
  expect(heart).toBeEnabled()
})

it('wraps keyboard focus through the reaction menu and returns focus on Escape', () => {
  render(() => <Reactions canReact onToggleReaction={vi.fn()} />)
  const trigger = screen.getByRole('button', {name: 'Add reaction'})
  fireEvent.keyDown(trigger, {key: 'ArrowUp'})
  flush()
  const last = screen.getByRole('menuitemcheckbox', {name: 'Eyes'})
  expect(last).toHaveFocus()
  fireEvent.keyDown(last, {key: 'ArrowRight'})
  const first = screen.getByRole('menuitemcheckbox', {name: '+1'})
  expect(first).toHaveFocus()
  fireEvent.keyDown(first, {key: 'Escape'})
  flush()
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('menu')).toBeNull()
})
