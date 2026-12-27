'use client'

import {SearchIcon, XIcon} from '@primer/octicons-react'
import {ActionList, ActionMenu, Button, CounterLabel, IconButton, TextInput} from '@primer/react'
import {useRef, useSyncExternalStore, type KeyboardEventHandler} from 'react'
import styles from './SearchControls.module.css'

const subscribe = () => () => {}
const client = () => true
const server = () => false

// A static page without JavaScript should show the full list and no inert controls.
export function useSearchReady() {
  return useSyncExternalStore(subscribe, client, server)
}

export interface SearchMenu {
  label: string
  value: string
  options: {label: string; value: string}[]
  counts?: ReadonlyMap<string, number>
  onChange: (value: string) => void
}

interface SearchControlsProps {
  label: string
  placeholder?: string
  showIcon?: boolean
  query: string
  onQueryChange: (query: string) => void
  onInputFocus?: () => void
  onInputKeyDown?: KeyboardEventHandler<HTMLInputElement>
  menus: SearchMenu[]
  retry?: () => void
  retryLabel?: string
  status: string
  clearLabel: string
  onClear: () => void
  close?: {label: string; onClick: () => void}
}

export function SearchControls({
  label,
  placeholder,
  showIcon,
  query,
  onQueryChange,
  onInputFocus,
  onInputKeyDown,
  menus,
  retry,
  retryLabel,
  status,
  clearLabel,
  onClear,
  close,
}: SearchControlsProps) {
  const input = useRef<HTMLInputElement>(null)
  // Each menu puts its default first. For article sorting that changes with the query.
  const choices = menus.map(menu => ({
    ...menu,
    selected: menu.options.find(option => option.value === menu.value) ?? menu.options[0],
  }))
  const summary = choices.filter(menu => menu.selected !== menu.options[0]).map(menu => menu.selected.label)
  const active = Boolean(query.trim() || summary.length)

  return (
    <>
      <div className={styles.controls}>
        <div className={styles.field}>
          {/* Native search inputs can consume Escape to clear the query before the modal gets it. */}
          <TextInput
            ref={input}
            type={close ? 'text' : 'search'}
            role={close ? 'searchbox' : undefined}
            inputMode="search"
            block
            aria-label={label}
            placeholder={placeholder ?? label}
            leadingVisual={showIcon ? SearchIcon : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onFocus={onInputFocus}
            onKeyDown={onInputKeyDown}
            onChange={event => onQueryChange(event.target.value)}
          />
        </div>
        {close && (
          <IconButton type="button" variant="invisible" icon={XIcon} aria-label={close.label} onClick={close.onClick} />
        )}
        {menus.length > 0 && (
          <div className={styles.menus} data-count={menus.length}>
            {choices.map(menu => (
              <ActionMenu key={menu.label}>
                <ActionMenu.Button type="button" className={styles.trigger} aria-description={menu.selected.label}>
                  {menu.label}
                </ActionMenu.Button>
                <ActionMenu.Overlay align="end" width="small" maxHeight="medium">
                  <ActionList selectionVariant="single">
                    {menu.options.map(option => {
                      const count = menu.counts && (menu.counts.get(option.value) ?? 0)
                      return (
                        <ActionList.Item
                          key={option.value}
                          selected={option === menu.selected}
                          disabled={count === 0 && option.value !== '' && option !== menu.selected}
                          onSelect={() => menu.onChange(option.value)}
                        >
                          {option.label}
                          {count !== undefined && (
                            <ActionList.TrailingVisual>
                              <CounterLabel>{count}</CounterLabel>
                            </ActionList.TrailingVisual>
                          )}
                        </ActionList.Item>
                      )
                    })}
                  </ActionList>
                </ActionMenu.Overlay>
              </ActionMenu>
            ))}
          </div>
        )}
      </div>
      <div className={active ? styles.feedback : 'sr-only'}>
        <span role="status" className={styles.status}>
          {[status, ...summary].join(' · ')}
        </span>
        {retry && (
          <Button variant="invisible" type="button" size="small" onClick={retry}>
            {retryLabel}
          </Button>
        )}
        {active && !close && (
          <Button
            type="button"
            variant="invisible"
            size="small"
            leadingVisual={XIcon}
            onClick={() => {
              onClear()
              input.current?.focus()
            }}
          >
            {clearLabel}
          </Button>
        )}
      </div>
    </>
  )
}
