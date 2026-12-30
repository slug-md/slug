import type {D1Database, D1PreparedStatement, D1Result} from '@cloudflare/workers-types'

// D1 includes index and trigger writes in statement metadata. Unwrap
// instrumented statements before passing them to D1's native batch method.
export function countWrites(db: D1Database, record: (writes: number, reads: number) => void) {
  const raw = new WeakMap<D1PreparedStatement, D1PreparedStatement>()
  function tally<T>(r: D1Result<T>) {
    record(r.meta.rows_written, r.meta.rows_read)
    return r
  }
  function wrap(statement: D1PreparedStatement): D1PreparedStatement {
    const result = {
      bind: (...args: unknown[]) => wrap(statement.bind(...args)),
      run: async <T>() => tally(await statement.run<T>()),
      all: async <T>() => tally(await statement.all<T>()),
      // Native first() omits metadata. Execute the statement just once and
      // preserve first()'s row, named-column and no-result behavior.
      first: async <T>(column?: string): Promise<T | null> => {
        const [row] = tally(await statement.all()).results
        if (!row) return null
        if (column === undefined) return row as T
        if (!Object.hasOwn(row, column)) throw Error('D1_COLUMN_NOTFOUND: Column not found (' + column + ')')
        return row[column] as T
      },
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
