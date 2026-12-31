import styles from './Icons.module.css'
import svgArrowLeft from '@primer/octicons/build/svg/arrow-left-16.svg?raw'
import svgArrowUpRight from '@primer/octicons/build/svg/arrow-up-right-16.svg?raw'
import svgBook from '@primer/octicons/build/svg/book-16.svg?raw'
import svgBookmark from '@primer/octicons/build/svg/bookmark-16.svg?raw'
import svgBookmarkFill from '@primer/octicons/build/svg/bookmark-fill-16.svg?raw'
import svgComment from '@primer/octicons/build/svg/comment-16.svg?raw'
import svgCommentDiscussion from '@primer/octicons/build/svg/comment-discussion-16.svg?raw'
import svgHash from '@primer/octicons/build/svg/hash-16.svg?raw'
import svgKebabHorizontal from '@primer/octicons/build/svg/kebab-horizontal-16.svg?raw'
import svgLink from '@primer/octicons/build/svg/link-16.svg?raw'
import svgListUnordered from '@primer/octicons/build/svg/list-unordered-16.svg?raw'
import svgLock from '@primer/octicons/build/svg/lock-16.svg?raw'
import svgMarkdown from '@primer/octicons/build/svg/markdown-16.svg?raw'
import svgMarkGithub from '@primer/octicons/build/svg/mark-github-16.svg?raw'
import svgPencil from '@primer/octicons/build/svg/pencil-16.svg?raw'
import svgPeople from '@primer/octicons/build/svg/people-16.svg?raw'
import svgPerson from '@primer/octicons/build/svg/person-16.svg?raw'
import svgPlus from '@primer/octicons/build/svg/plus-16.svg?raw'
import svgReply from '@primer/octicons/build/svg/reply-16.svg?raw'
import svgRss from '@primer/octicons/build/svg/rss-16.svg?raw'
import svgSearch from '@primer/octicons/build/svg/search-16.svg?raw'
import svgSignOut from '@primer/octicons/build/svg/sign-out-16.svg?raw'
import svgSync from '@primer/octicons/build/svg/sync-16.svg?raw'
import svgTelescope from '@primer/octicons/build/svg/telescope-16.svg?raw'
import svgTrash from '@primer/octicons/build/svg/trash-16.svg?raw'
import svgUnlock from '@primer/octicons/build/svg/unlock-16.svg?raw'
import svgX from '@primer/octicons/build/svg/x-16.svg?raw'

// Only compile the Octicons used by the community. The markup comes from
// the package at build time, never from posts or profile data.
function icon(svg: string) {
  return (props: {size?: number; 'aria-label'?: string}) => (
    <span
      class={styles.icon}
      aria-hidden={props['aria-label'] ? undefined : 'true'}
      aria-label={props['aria-label']}
      role={props['aria-label'] ? 'img' : undefined}
      style={{width: (props.size ?? 16) + 'px', height: (props.size ?? 16) + 'px'}}
      // oxlint-disable-next-line solid/no-innerhtml -- Only the Octicons SVG imports above reach this helper.
      innerHTML={svg}
    />
  )
}

export const ArrowLeftIcon = icon(svgArrowLeft)
export const ArrowUpRightIcon = icon(svgArrowUpRight)
export const BookIcon = icon(svgBook)
export const BookmarkIcon = icon(svgBookmark)
export const BookmarkFillIcon = icon(svgBookmarkFill)
export const CommentIcon = icon(svgComment)
export const CommentDiscussionIcon = icon(svgCommentDiscussion)
export const HashIcon = icon(svgHash)
export const KebabHorizontalIcon = icon(svgKebabHorizontal)
export const LinkIcon = icon(svgLink)
export const ListUnorderedIcon = icon(svgListUnordered)
export const LockIcon = icon(svgLock)
export const MarkdownIcon = icon(svgMarkdown)
export const MarkGithubIcon = icon(svgMarkGithub)
export const PencilIcon = icon(svgPencil)
export const PeopleIcon = icon(svgPeople)
export const PersonIcon = icon(svgPerson)
export const PlusIcon = icon(svgPlus)
export const ReplyIcon = icon(svgReply)
export const RssIcon = icon(svgRss)
export const SearchIcon = icon(svgSearch)
export const SignOutIcon = icon(svgSignOut)
export const SyncIcon = icon(svgSync)
export const TelescopeIcon = icon(svgTelescope)
export const TrashIcon = icon(svgTrash)
export const UnlockIcon = icon(svgUnlock)
export const XIcon = icon(svgX)
