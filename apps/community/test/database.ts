import {readdirSync, readFileSync} from 'node:fs'
import type {D1Database} from '@cloudflare/workers-types'
import {unstable_splitSqlQuery} from 'wrangler'

export async function migrate(db: D1Database, include: (filename: string) => boolean = () => true) {
  const directory = new URL('../migrations/', import.meta.url)
  const files = readdirSync(directory)
    .filter(file => file.endsWith('.sql') && include(file))
    .sort()
  for (const file of files) {
    const sql = readFileSync(new URL(file, directory), 'utf8')
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)))
  }
}
