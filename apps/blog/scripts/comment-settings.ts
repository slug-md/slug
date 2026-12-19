import type {CommentInputPosition, CommentSortOrder} from '@slug/contract'

const DISABLED_TOKENS = new Set(['0', 'false', 'no', 'off', 'none'])

export function parseBoolEnv(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue
  const lower = raw.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(lower)) return true
  if (['0', 'false', 'no', 'off'].includes(lower)) return false
  throw new Error(`Invalid boolean value "${raw}"`)
}

function parseInputPositionEnv(raw: string | undefined): CommentInputPosition | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const lower = raw.trim().toLowerCase()
  if (lower === 'top' || lower === 'bottom') return lower
  throw new Error(`Invalid SLUG_COMMENTS_INPUT_POSITION "${raw}" (expected "top" or "bottom")`)
}

function parseDefaultOrderEnv(raw: string | undefined): CommentSortOrder | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const lower = raw.trim().toLowerCase()
  if (lower === 'oldest' || lower === 'newest') return lower
  throw new Error(`Invalid SLUG_COMMENTS_DEFAULT_ORDER "${raw}" (expected "oldest" or "newest")`)
}

export function commentSettings(env: Record<string, string | undefined> = process.env) {
  const rawOrigin = env.SLUG_COMMENTS_ORIGIN?.trim() || undefined
  const originExplicitlyDisabled = rawOrigin !== undefined && DISABLED_TOKENS.has(rawOrigin.toLowerCase())
  const commentsOrigin = originExplicitlyDisabled ? undefined : rawOrigin
  const hasExplicitComments = env.SLUG_COMMENTS !== undefined && env.SLUG_COMMENTS.trim() !== ''
  const comments = originExplicitlyDisabled
    ? false
    : hasExplicitComments
      ? parseBoolEnv(env.SLUG_COMMENTS, false)
      : Boolean(commentsOrigin)
  const commentsInputPosition = parseInputPositionEnv(env.SLUG_COMMENTS_INPUT_POSITION)
  const commentsDefaultOrder = parseDefaultOrderEnv(env.SLUG_COMMENTS_DEFAULT_ORDER)
  return {
    comments: originExplicitlyDisabled || hasExplicitComments || commentsOrigin ? comments : undefined,
    discussionCategory: env.SLUG_DISCUSSION_CATEGORY?.trim() || undefined,
    commentsOrigin,
    ...(commentsInputPosition ? {commentsInputPosition} : {}),
    ...(commentsDefaultOrder ? {commentsDefaultOrder} : {}),
  }
}
