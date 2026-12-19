'use client'

import {Link as PrimerLink, type LinkProps as PrimerLinkProps} from '@primer/react'
import NextLink, {type LinkProps as NextLinkProps} from 'next/link'

export type NextPrimerLinkProps = Omit<PrimerLinkProps, 'as' | 'href'> & Omit<NextLinkProps, 'as'>

export function NextPrimerLink(props: NextPrimerLinkProps) {
  return <PrimerLink as={NextLink} {...props} />
}
