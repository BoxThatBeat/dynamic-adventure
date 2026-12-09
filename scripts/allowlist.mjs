#!/usr/bin/env node
// Manage who may play (Firestore `allowlist/{lower-cased email}`) from the terminal.
//
//   npm run allowlist -- add player@example.com [more@example.com ...] [--note "who"] --project <project-id>
//   npm run allowlist -- remove player@example.com [...] --project <project-id>
//   npm run allowlist -- list --project <project-id>
//   npm run allowlist -- admin you@example.com --project <project-id>
//   npm run allowlist -- unadmin you@example.com --project <project-id>
//
// M19: `add` makes someone OWNER-FUNDED (they play on your Gemini key), exactly as before; an entry
// that was "plays on their own key" (approved on the admin page) is switched to your key. `remove`
// takes their access away entirely (and deletes any Gemini key they stored). `admin` gives an
// address the admin page (creating an owner-funded entry if there is none); `unadmin` takes it
// away. The admin flag can be set only here: no client and no callable can write it. `list` shows
// who pays for whom and who is admin.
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

const { FieldValue } = require('firebase-admin/firestore')

const COLLECTION = 'allowlist'
const COMMANDS = ['add', 'remove', 'list', 'admin', 'unadmin']
const USAGE = `Usage:
  npm run allowlist -- add <email> [<email> ...] [--note "text"] --project <project-id>
      Let them play on YOUR Gemini key (owner-funded). Someone approved on the admin page to play
      on their own key is switched to your key.
  npm run allowlist -- remove <email> [<email> ...] --project <project-id>
      Take their access away (owner-funded or approved), and delete any Gemini key they stored.
  npm run allowlist -- list --project <project-id>
      Everyone with access: who plays on your key, who on their own, who is admin.
  npm run allowlist -- admin <email> [<email> ...] --project <project-id>
      Give them the in-app admin page (adds them as owner-funded if they have no entry).
  npm run allowlist -- unadmin <email> [<email> ...] --project <project-id>
      Take the admin page away (their access stays as it is).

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
if (!COMMANDS.includes(args.command)) fail(`unknown command "${args.command}".`)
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

/** Same reading as the server (functions/src/access/allowlist.ts parseEntry) and the rules. */
function fundingOf(data) {
  if (!('funding' in data) || data.funding === 'owner') return 'owner'
  return data.funding === 'own' ? 'own' : null
}
const FUNDING_LABEL = { owner: 'your key', own: 'own key' }

/** Delete every stored Gemini key of this person (by the uid the entry is tied to, and by address). */
async function deleteKeys(email, uid) {
  const refs = new Map()
  for (const doc of (await db.collection('byokKeys').where('email', '==', email).get()).docs) refs.set(doc.id, doc.ref)
  if (typeof uid === 'string' && uid) {
    const own = db.collection('byokKeys').doc(uid)
    if ((await own.get()).exists) refs.set(uid, own)
  }
  for (const ref of refs.values()) await ref.delete()
  return refs.size
}

try {
  if (args.command === 'list') {
    const snap = await col.get()
    if (snap.empty) console.log('(the allowlist is empty: nobody can play)')
    for (const doc of [...snap.docs].sort((a, b) => a.id.localeCompare(b.id))) {
      const data = doc.data()
      const { note, addedAtMs, approvedAtMs } = data
      const funding = fundingOf(data)
      const when = typeof approvedAtMs === 'number' ? approvedAtMs : addedAtMs
      const added = typeof when === 'number' ? new Date(when).toISOString().slice(0, 10) : ''
      console.log(
        [doc.id, funding ? FUNDING_LABEL[funding] : `UNKNOWN funding "${String(data.funding)}" (admits nobody)`, data.admin === true ? 'ADMIN' : '', added, typeof note === 'string' ? note : '']
          .filter(Boolean)
          .join('  '),
      )
    }
  } else if (args.command === 'add') {
    for (const email of emails) {
      const ref = col.doc(email)
      const snap = await ref.get()
      if (snap.exists) {
        const switched = fundingOf(snap.data()) !== 'owner'
        if (args.note || switched) await ref.set({ ...(args.note && { note: args.note }), ...(switched && { funding: 'owner', fundingChangedAtMs: Date.now(), fundingChangedBy: 'npm run allowlist' }) }, { merge: true })
        console.log(`already listed: ${email}${switched ? ' (now plays on your key)' : ''}${args.note ? ' (note updated)' : ''}`)
      } else {
        await ref.set({ addedAtMs: Date.now(), ...(args.note && { note: args.note }) })
        console.log(`added: ${email} (plays on your key)`)
      }
    }
  } else if (args.command === 'admin' || args.command === 'unadmin') {
    const on = args.command === 'admin'
    for (const email of emails) {
      const ref = col.doc(email)
      const snap = await ref.get()
      if (!snap.exists) {
        if (!on) {
          console.log(`not listed: ${email}`)
          continue
        }
        await ref.set({ addedAtMs: Date.now(), admin: true })
        console.log(`added: ${email} (plays on your key) and made admin`)
      } else if ((snap.get('admin') === true) === on) {
        console.log(`${on ? 'already admin' : 'not admin'}: ${email}`)
      } else {
        await ref.update({ admin: on ? true : FieldValue.delete() })
        console.log(on ? `admin: ${email} (the admin page is in their user menu after they sign in again or reload)` : `no longer admin: ${email}`)
      }
    }
  } else {
    for (const email of emails) {
      const ref = col.doc(email)
      const snap = await ref.get()
      if (!snap.exists) {
        console.log(`not listed: ${email}`)
        continue
      }
      await ref.delete()
      const keys = await deleteKeys(email, snap.get('uid'))
      console.log(`removed: ${email}${keys ? ' and their stored Gemini key' : ''} (running game servers may still admit them for up to a minute)`)
    }
  }
} catch (err) {
  console.error(`allowlist: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
}
