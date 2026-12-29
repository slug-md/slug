import type {InterfaceLanguage} from '@slug/contract'

// A DOM boundary lets a host use its own JSX runtime and document shell.
export interface InlineOptions {
  query: string
  loginUrl: string
  language: InterfaceLanguage
}

export function mountDiscussion(element: HTMLElement, options: InlineOptions): () => void
