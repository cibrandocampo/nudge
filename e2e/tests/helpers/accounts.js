import { SEED } from './constants.js'

/**
 * Call the administration API as the administrator, in a session of its own (the
 * page's cookies stay as they are): `asAdmin(playwright, (api) => api.patch('access/', …))`.
 */
export async function asAdmin(playwright, run) {
  const context = await playwright.request.newContext({ baseURL: process.env.BASE_URL ?? 'http://localhost:15173' })
  try {
    const { email, password } = SEED.admin
    const session = await answerOf(await context.post('/api/auth/login/verify/', { data: { email, password } }))
    const call = (method) => async (path, data) =>
      answerOf(
        await context.fetch(`/api/auth/${path}`, {
          method,
          data,
          headers: { Authorization: `Bearer ${session.access}` },
        }),
      )
    return await run({ get: call('GET'), post: call('POST'), patch: call('PATCH') })
  } finally {
    await context.dispose()
  }
}

async function answerOf(res) {
  if (!res.ok()) throw new Error(`${res.url()} answered ${res.status()}: ${await res.text()}`)
  return res.status() === 204 ? null : res.json()
}
