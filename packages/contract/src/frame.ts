import {isInterfaceLanguage, type InterfaceLanguage} from './language'
import {EMBED_PROTOCOL_VERSION, type ThemeMode} from './constants'

export interface FrameReadyMessage {
  v: typeof EMBED_PROTOCOL_VERSION
  type: 'ready'
}

export interface FrameThemeMessage {
  v: typeof EMBED_PROTOCOL_VERSION
  type: 'theme'
  theme: ThemeMode
}

export interface FrameResizeMessage {
  v: typeof EMBED_PROTOCOL_VERSION
  type: 'resize'
  height: number
}

export interface DiscussionMetadata {
  id: string | null
  url: string | null
  locked: boolean
  commentCount: number
  replyCount: number
  reactionCount: number
  upvoteCount: number
}

export interface FrameMetadataMessage {
  v: typeof EMBED_PROTOCOL_VERSION
  type: 'metadata'
  discussion: DiscussionMetadata
}

export interface FrameErrorMessage {
  v: typeof EMBED_PROTOCOL_VERSION
  type: 'error'
  message: string
}

export type FrameChildMessage = FrameReadyMessage | FrameResizeMessage | FrameMetadataMessage | FrameErrorMessage
export interface ArticleMetadata {
  title?: string
  description?: string
}

export function parseArticleMetadata(value: unknown): ArticleMetadata | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const {title, description} = value as ArticleMetadata
  return {
    title: typeof title === 'string' ? title.trim().slice(0, 200) : undefined,
    description: typeof description === 'string' ? description.trim().slice(0, 500) : undefined,
  }
}

export type FrameParentMessage =
  | FrameThemeMessage
  | {v: typeof EMBED_PROTOCOL_VERSION; type: 'language'; language: InterfaceLanguage}
  | {v: typeof EMBED_PROTOCOL_VERSION; type: 'article'; metadata: ArticleMetadata}
export type FrameMessage = FrameChildMessage | FrameParentMessage

export const FRAME_MIN_HEIGHT_PX = 160
export const FRAME_MAX_HEIGHT_PX = 20000

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function parseDiscussionMetadata(value: unknown): DiscussionMetadata | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const d = value as Record<string, unknown>
  let id: string | null
  if (d.id === null) {
    id = null
  } else if (typeof d.id === 'string' && d.id.trim().length > 0) {
    id = d.id.trim().slice(0, 200)
  } else {
    return null
  }

  let url: string | null
  if (d.url === null) {
    url = null
  } else if (typeof d.url === 'string' && (d.url.startsWith('https://') || d.url.startsWith('http://'))) {
    url = d.url.slice(0, 2048)
  } else {
    return null
  }

  if (typeof d.locked !== 'boolean') return null
  if (
    !isNonNegativeInt(d.commentCount) ||
    !isNonNegativeInt(d.replyCount) ||
    !isNonNegativeInt(d.reactionCount) ||
    !isNonNegativeInt(d.upvoteCount)
  ) {
    return null
  }

  return {
    id,
    url,
    locked: d.locked,
    commentCount: d.commentCount,
    replyCount: d.replyCount,
    reactionCount: d.reactionCount,
    upvoteCount: d.upvoteCount,
  }
}

export function parseFrameChildMessage(data: unknown): FrameChildMessage | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const msg = data as Record<string, unknown>
  if (msg.v !== EMBED_PROTOCOL_VERSION) return null
  if (msg.type === 'ready') {
    return {v: EMBED_PROTOCOL_VERSION, type: 'ready'}
  }
  if (msg.type === 'resize') {
    if (typeof msg.height !== 'number' || !Number.isFinite(msg.height) || msg.height <= 0) {
      return null
    }
    return {
      v: EMBED_PROTOCOL_VERSION,
      type: 'resize',
      height: Math.min(Math.max(Math.ceil(msg.height), FRAME_MIN_HEIGHT_PX), FRAME_MAX_HEIGHT_PX),
    }
  }
  if (msg.type === 'metadata') {
    const discussion = parseDiscussionMetadata(msg.discussion)
    return discussion ? {v: EMBED_PROTOCOL_VERSION, type: 'metadata', discussion} : null
  }
  if (msg.type === 'error') {
    if (typeof msg.message !== 'string') return null
    const message = msg.message.trim().slice(0, 500)
    return message ? {v: EMBED_PROTOCOL_VERSION, type: 'error', message} : null
  }
  return null
}

export function parseFrameParentMessage(data: unknown): FrameParentMessage | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const msg = data as Record<string, unknown>
  if (msg.v !== EMBED_PROTOCOL_VERSION) return null
  if (msg.type === 'article') {
    const metadata = parseArticleMetadata(msg.metadata)
    return metadata ? {v: EMBED_PROTOCOL_VERSION, type: 'article', metadata} : null
  }
  if (msg.type === 'language' && isInterfaceLanguage(msg.language)) {
    return {v: EMBED_PROTOCOL_VERSION, type: 'language', language: msg.language}
  }
  if (msg.type === 'theme' && (msg.theme === 'light' || msg.theme === 'dark')) {
    return {v: EMBED_PROTOCOL_VERSION, type: 'theme', theme: msg.theme}
  }
  return null
}
