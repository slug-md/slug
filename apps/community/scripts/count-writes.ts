import type {D1Database, D1PreparedStatement, D1Result} from '@cloudflare/workers-types'

// D1 includes index and trigger writes in statement metadata. Unwrap
// instrumented statements before passing them to D1's native batch method.
export function countWrites(db: D1Database, record: (n: number) => void) {
  const raw = new WeakMap<D1PreparedStatement, D1PreparedStatement>()
  function tally<T>(r: D1Result<T>) {
    record(r.meta.rows_written)
    return r
  }
  function wrap(statement: D1PreparedStatement): D1PreparedStatement {
    const result = {
      bind: (...args: unknown[]) => wrap(statement.bind(...args)),
      run: async <T>() => tally(await statement.run<T>()),
      all: async <T>() => tally(await statement.all<T>()),
      first: statement.first.bind(statement),
      raw: statement.raw.bind(statement),
    }
    raw.set(result, statement)
    return result
  }
  return {
    prepare: (query: string) => wrap(db.prepare(query)),
    batch: async <T>(statements: D1PreparedStatement[]) =>
      (await db.batch<T>(statements.map(statement => raw.get(statement)!))).map(tally<T>),
  } as D1Database
}
