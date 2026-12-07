#!/usr/bin/env node
// Manage the guest list (Firestore `allowlist/{lower-cased email}`) from the terminal.
//
//   npm run allowlist -- add player@example.com [more@example.com ...] [--note "who"] --project <project-id>
//   npm run allowlist -- remove player@example.com [...] --project <project-id>
//   npm run allowlist -- list --project <project-id>
//
// --project is required: the script never guesses (it does not read .firebaserc or gcloud's
// default). Credentials: application-default credentials (`gcloud auth application-default login`,
// or GOOGLE_APPLICATION_CREDENTIALS). With FIRESTORE_EMULATOR_HOST set (e.g. 127.0.0.1:8080) it
// talks to the Firestore emulator instead and needs no credentials.
// Addresses are trimmed and lower-cased and otherwise stored exactly as typed (Gmail dots and
// +tags are not normalised), the same rule the server uses (shared/src/firestore.ts allowlistId).
import { createRequire } from 'node:module'

// firebase-admin is a dependency of functions/, not of the root package.
const require = createRequire(new URL('../functions/package.json', import.meta.url))
const { initializeApp, applicationDefault } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')

const COLLECTION = 'allowlist'
const USAGE = `Usage:
  npm run allowlist -- add <email> [<email> ...] [--note "text"] --project <project-id>
  npm run allowlist -- remove <email> [<email> ...] --project <project-id>
  npm run allowlist -- list --project <project-id>

--project is required. Uses application-default credentials, or the Firestore emulator when
FIRESTORE_EMULATOR_HOST is set.`

function fail(message) {
  console.error(`allowlist: ${message}\n\n${USAGE}`)
  process.exit(2)
}

function parseArgs(argv) {
  const out = { command: null, emails: [], project: null, note: null }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const flag = /^--(project|note)(?:=(.*))?$/.exec(arg)
    if (flag) {
      const value = flag[2] ?? argv[++i]
      if (value === undefined || value === '') fail(`--${flag[1]} needs a value.`)
      out[flag[1]] = value
    } else if (arg === '-h' || arg === '--help') {
      console.log(USAGE)
      process.exit(0)
    } else if (arg.startsWith('-')) {
      fail(`unknown option ${arg}`)
    } else if (!out.command) {
      out.command = arg
    } else {
      out.emails.push(arg)
    }
  }
  return out
}

const normalise = (email) => email.trim().toLowerCase()
const looksLikeEmail = (email) => /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)

const args = parseArgs(process.argv.slice(2))
if (!args.command) fail('no command given.')
if (!['add', 'remove', 'list'].includes(args.command)) fail(`unknown command "${args.command}".`)
if (!args.project) fail('--project is required (the script never guesses which project to change).')
if (args.command === 'list' && args.emails.length) fail('list takes no addresses.')
if (args.command !== 'list' && !args.emails.length) fail(`${args.command} needs at least one email address.`)
if (args.note && args.command !== 'add') fail('--note only goes with add.')
const emails = args.emails.map(normalise)
for (const email of emails) if (!looksLikeEmail(email)) fail(`"${email}" does not look like an email address.`)

const emulator = process.env.FIRESTORE_EMULATOR_HOST
if (!emulator && args.project.startsWith('demo-')) fail(`"${args.project}" is a demo project, which exists only in the emulator: set FIRESTORE_EMULATOR_HOST.`)
console.error(emulator ? `allowlist: Firestore emulator at ${emulator}, project ${args.project}` : `allowlist: project ${args.project} (application-default credentials)`)

const app = initializeApp(emulator ? { projectId: args.project } : { projectId: args.project, credential: applicationDefault() })
const db = getFirestore(app)
const col = db.collection(COLLECTION)

try {
  if (args.command === 'list') {
    const snap = await col.get()
    if (snap.empty) console.log('(the allowlist is empty: nobody can play)')
    for (const doc of [...snap.docs].sort((a, b) => a.id.localeCompare(b.id))) {
      const { note, addedAtMs } = doc.data()
      const added = typeof addedAtMs === 'number' ? new Date(addedAtMs).toISOString().slice(0, 10) : ''
      console.log([doc.id, added, typeof note === 'string' ? note : ''].filter(Boolean).join('  '))
    }
  } else if (args.command === 'add') {
    for (const email of emails) {
      const ref = col.doc(email)
      if ((await ref.get()).exists) {
        if (args.note) await ref.set({ note: args.note }, { merge: true })
        console.log(`already listed: ${email}${args.note ? ' (note updated)' : ''}`)
      } else {
        await ref.set({ addedAtMs: Date.now(), ...(args.note && { note: args.note }) })
        console.log(`added: ${email}`)
      }
    }
  } else {
    for (const email of emails) {
      const ref = col.doc(email)
      if (!(await ref.get()).exists) {
        console.log(`not listed: ${email}`)
        continue
      }
      await ref.delete()
      console.log(`removed: ${email} (running game servers may still admit them for up to a minute)`)
    }
  }
} catch (err) {
  console.error(`allowlist: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
}
