import type {GetServerSidePropsContext} from 'next'
import {timeline} from '../../worker/render'

export {default} from '../index'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return timeline(context, true)
}
