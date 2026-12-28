export type Payload = Record<string, unknown>
export async function request<T>(query: string, data?: Payload, path = '/api/thread'): Promise<T> {
  const r = await fetch(path + '?' + query, {
    credentials: 'same-origin',
    redirect: 'error',
    ...(data && {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)}),
  })
  if (!r.ok) {
    const error = await r.json()
    throw new Error(error.error || 'Request failed.')
  }
  return r.json()
}
