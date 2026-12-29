import type {GetServerSidePropsContext} from 'next'
import {topicDirectory} from '../../worker/render'

export {default} from '../topics'

export async function getServerSideProps(context: GetServerSidePropsContext) {
  return topicDirectory(context, true)
}
