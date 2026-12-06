// One shared server for the API test files. Creates an editor, a second admin and a publisher through the real invite flow.
import type { TestProject } from 'vitest/node'
import { Client } from './client'
import { ADMIN_EMAIL, lastEmail, PASSWORD, startServer, tokenFrom, type TestServer } from './server'

let server: TestServer

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string
    outbox: string
    users: { admin: string; editor: string; admin2: string; publisher: string; password: string }
  }
}

export default async function setup(project: TestProject) {
  // Every file signs in on this one server; the default per-email sign-in limit is for real people.
  server = await startServer({ SITEBUILDER_LOGIN_LIMIT: '1000' })
  const admin = new Client(server.baseUrl)
  await admin.login(ADMIN_EMAIL, PASSWORD)
  const PEOPLE = [['editor@example.org', 'editor', 'Asha'], ['priya@example.org', 'admin', 'Priya'], ['pat@example.org', 'publisher', 'Pat']] as const
  for (const [email, role, name] of PEOPLE) {
    const r = await admin.post('/users', { email, name, role })
    if (r.status !== 200) throw new Error(`invite ${email}: ${JSON.stringify(r.body)}`)
    let token = ''
    for (let i = 0; i < 100 && !token; i++) {
      await new Promise((res) => setTimeout(res, 100))
      try {
        token = tokenFrom(lastEmail(server.outbox, email).text)
      } catch {}
    }
    const accept = await new Client(server.baseUrl).post('/auth/invite/accept', { token, name, password: PASSWORD })
    if (accept.status !== 200) throw new Error(`accept ${email}: ${JSON.stringify(accept.body)}`)
  }
  project.provide('baseUrl', server.baseUrl)
  project.provide('outbox', server.outbox)
  project.provide('users', { admin: ADMIN_EMAIL, editor: 'editor@example.org', admin2: 'priya@example.org', publisher: 'pat@example.org', password: PASSWORD })
  return async () => {
    await server.stop()
  }
}
