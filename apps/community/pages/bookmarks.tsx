import type {GetServerSidePropsContext} from 'next'
import {bookmarks} from '../worker/render'
import {BookmarksPage, type BookmarksProps} from '../src/Bookmarks'
import {PageError} from '../src/PageError'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return bookmarks(context)
}

export default function Bookmarks(props: BookmarksProps | {error: string}) {
  if ('error' in props) return <PageError error={props.error} />
  return <BookmarksPage {...props} />
}
