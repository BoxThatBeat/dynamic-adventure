#!/usr/bin/env node
// Remove the legacy global media (from before M17) that no remaining adventure references.
//
//   npm run legacy-media -- --project <project-id> [--bucket <bucket>]            (dry run: lists only)
//   npm run legacy-media -- --project <project-id> [--bucket <bucket>] --apply    (deletes)
//
// Before M17 every generated picture, voice clip, character theme and crafting recipe lived in
// shared global places: Firestore `assets/{id}`, `themes/{id}`, `ttsClips/{id}`, `recipes/{key}`
// and Storage `assets/{id}.webp`, `assets/{id}-thumb.webp`, `asset-sources/{id}`,
// `assets/tts/{id}.mp3`, `assets/themes/{id}.mp3`. Since M17 everything new is stored under its
// adventure; old saves still read these global copies (read-only), and deleting an adventure never
// deletes them. This script finds what is still in use and removes the rest:
//
//   - pictures: kept if any document under any adventure (at any depth) mentions the id, plus every
//     picture such a kept picture was edited from (its parentId chain); the rest are deleted, with
//     their files.
//   - themes: kept if any adventure document mentions the id; the rest are deleted, with their file.
//   - voice clips and recipes are found by content, not by id, so they are kept while any adventure
//     from before M17 remains (one with no `mediaHome`, or `mediaHome: 'global'`) and all deleted
//     once none does.
//   - stray files under assets/ and asset-sources/ whose id is not kept are deleted too; files of an
//     unknown shape are listed and left alone.
//
// It is a dry run unless --apply is given: it prints what it would delete and changes nothing.
// --project is required (the script never guesses). --bucket defaults to <project>.appspot.com.
// Credentials: application-default credentials (`gcloud auth application-default login`, or
// GOOGLE_APPLICATION_CREDENTIALS). With FIRESTORE_EMULATOR_HOST and FIREBASE_STORAGE_EMULATOR_HOST
// set it talks to the emulators instead (both must be set, so it never mixes emulator Firestore with
// a live bucket). Safe to repeat. Best run while nobody is playing an old save: a save that starts
// showing an unreferenced global picture during the run could lose it.
import { createRequire } from 'node:module'

// firebase-admin is a dependency of functions/, not of the root package.
const require = createRequire(new URL('../functions/package.json', import.meta.url))
const { initializeApp, applicationDefault } = require('firebase-admin/app')
const { getFirestore, FieldPath } = require('firebase-admin/firestore')
const { getStorage } = require('firebase-admin/storage')

const USAGE = `Usage:
  npm run legacy-media -- --project <project-id> [--bucket <bucket>]           dry run (default)
  npm run legacy-media -- --project <project-id> [--bucket <bucket>] --apply   delete

--project is required. --bucket defaults to <project-id>.appspot.com. Uses application-default
credentials, or the emulators when FIRESTORE_EMULATOR_HOST and FIREBASE_STORAGE_EMULATOR_HOST are set.`

function fail(message) {
  console.error(`legacy-media: ${message}\n\n${USAGE}`)
  process.exit(2)
}

function parseArgs(argv) {
  const out = { project: null, bucket: null, apply: false, verbose: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const flag = /^--(project|bucket)(?:=(.*))?$/.exec(arg)
    if (flag) {
      const value = flag[2] ?? argv[++i]
      if (value === undefined || value === '') fail(`--${flag[1]} needs a value.`)
      out[flag[1]] = value
    } else if (arg === '--apply') out.apply = true
    else if (arg === '--verbose' || arg === '-v') out.verbose = true
    else if (arg === '-h' || arg === '--help') {
      console.log(USAGE)
      process.exit(0)
    } else fail(`unknown argument ${arg}`)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
if (!args.project) fail('--project is required (the script never guesses which project to change).')
const fsEmu = process.env.FIRESTORE_EMULATOR_HOST
const stEmu = process.env.FIREBASE_STORAGE_EMULATOR_HOST
if (!!fsEmu !== !!stEmu) fail('set both FIRESTORE_EMULATOR_HOST and FIREBASE_STORAGE_EMULATOR_HOST, or neither.')
if (!fsEmu && args.project.startsWith('demo-')) fail(`"${args.project}" is a demo project, which exists only in the emulators: set the emulator hosts.`)
const bucketName = args.bucket ?? `${args.project}.appspot.com`
console.error(
  `legacy-media: ${fsEmu ? `emulators (Firestore ${fsEmu}, Storage ${stEmu})` : 'application-default credentials'}, project ${args.project}, bucket ${bucketName}; ${args.apply ? 'APPLY: deleting' : 'dry run: nothing is deleted (add --apply)'}`,
)

const app = initializeApp(fsEmu ? { projectId: args.project, storageBucket: bucketName } : { projectId: args.project, storageBucket: bucketName, credential: applicationDefault() })
const db = getFirestore(app)
const bucket = getStorage(app).bucket(bucketName)

const ID = /[a-f0-9]{40}/g
const PAGE = 300

/** Every document of a collection, page by page (ordered by id). */
async function* pages(col) {
  let last = null
  for (;;) {
    let q = col.orderBy(FieldPath.documentId()).limit(PAGE)
    if (last) q = q.startAfter(last)
    const snap = await q.get()
    for (const d of snap.docs) yield d
    if (snap.size < PAGE) return
    last = snap.docs.at(-1)
  }
}

/** Every 40-hex id mentioned in a value (ids, parent ids, and file paths/URLs that embed one). */
function collectIds(value, into) {
  if (typeof value === 'string') {
    for (const m of value.matchAll(ID)) into.add(m[0])
  } else if (Array.isArray(value)) {
    for (const v of value) collectIds(v, into)
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectIds(v, into)
  }
}

/** Walk a document and everything under it. */
async function walk(ref, visit) {
  for (const col of await ref.listCollections()) {
    for await (const d of pages(col)) {
      visit(d)
      await walk(d.ref, visit)
    }
  }
}

async function listFiles(prefix) {
  const out = []
  let query = { prefix, maxResults: 1000, autoPaginate: false }
  for (;;) {
    const [files, next] = await bucket.getFiles(query)
    out.push(...files.map((f) => f.name))
    if (!next?.pageToken) return out
    query = { ...query, pageToken: next.pageToken }
  }
}

/** The kind and id of a legacy global file, or null for an unknown shape. */
function legacyFile(name) {
  let m
  if ((m = /^assets\/tts\/([a-f0-9]{40})\.mp3$/.exec(name))) return { kind: 'tts', id: m[1] }
  if ((m = /^assets\/themes\/([a-f0-9]{40})\.mp3$/.exec(name))) return { kind: 'theme', id: m[1] }
  if ((m = /^assets\/([a-f0-9]{40})(?:-thumb)?\.webp$/.exec(name))) return { kind: 'asset', id: m[1] }
  if ((m = /^asset-sources\/([a-f0-9]{40})$/.exec(name))) return { kind: 'asset', id: m[1] }
  return null
}

try {
  // 1. What every adventure (and everything under it) mentions, and whether any old save remains.
  const mentioned = new Set()
  let adventures = 0
  let legacyAdventures = 0
  for await (const adv of pages(db.collection('adventures'))) {
    adventures++
    const home = adv.get('mediaHome')
    if (home !== 'adventure') legacyAdventures++
    collectIds(adv.data(), mentioned)
    await walk(adv.ref, (d) => collectIds(d.data(), mentioned))
  }

  // 2. Global pictures: the mentioned ones and their parentId chains are kept.
  const assets = new Map()
  for await (const d of pages(db.collection('assets'))) assets.set(d.id, d.get('parentId') ?? null)
  const keepAssets = new Set()
  for (const id of assets.keys()) {
    if (!mentioned.has(id)) continue
    for (let cur = id, n = 0; cur && assets.has(cur) && !keepAssets.has(cur) && n < 64; n++) {
      keepAssets.add(cur)
      cur = assets.get(cur)
    }
  }
  const dropAssets = [...assets.keys()].filter((id) => !keepAssets.has(id)).sort()

  // 3. Global themes: the mentioned ones are kept.
  const themes = []
  for await (const d of pages(db.collection('themes'))) themes.push(d.id)
  const keepThemes = new Set(themes.filter((id) => mentioned.has(id)))
  const dropThemes = themes.filter((id) => !keepThemes.has(id)).sort()

  // 4. Voice clips and recipes: all kept while an old save remains, else all dropped.
  const clips = []
  const recipes = []
  for await (const d of pages(db.collection('ttsClips'))) clips.push(d.id)
  for await (const d of pages(db.collection('recipes'))) recipes.push(d.id)
  const keepContentCaches = legacyAdventures > 0
  const dropClips = keepContentCaches ? [] : clips.sort()
  const dropRecipes = keepContentCaches ? [] : recipes.sort()

  // 5. Files under the legacy prefixes.
  const files = [...(await listFiles('assets/')), ...(await listFiles('asset-sources/'))]
  const unknownFiles = []
  const dropFiles = []
  for (const name of files) {
    const f = legacyFile(name)
    if (!f) unknownFiles.push(name)
    else if (f.kind === 'asset' && !keepAssets.has(f.id)) dropFiles.push(name)
    else if (f.kind === 'theme' && !keepThemes.has(f.id)) dropFiles.push(name)
    else if (f.kind === 'tts' && !keepContentCaches) dropFiles.push(name)
  }
  dropFiles.sort()

  const report = {
    adventures,
    legacyAdventures,
    assets: { total: assets.size, keep: keepAssets.size, delete: dropAssets.length },
    themes: { total: themes.length, keep: keepThemes.size, delete: dropThemes.length },
    ttsClips: { total: clips.length, delete: dropClips.length },
    recipes: { total: recipes.length, delete: dropRecipes.length },
    files: { total: files.length, delete: dropFiles.length, unknownKept: unknownFiles.length },
  }
  console.log(JSON.stringify(report))
  const show = (label, list) => {
    if (!list.length) return
    const shown = args.verbose ? list : list.slice(0, 20)
    console.log(`${args.apply ? 'deleting' : 'would delete'} ${list.length} ${label}:`)
    for (const x of shown) console.log(`  ${x}`)
    if (shown.length < list.length) console.log(`  … and ${list.length - shown.length} more (--verbose lists all)`)
  }
  show('global picture docs (assets/)', dropAssets)
  show('global theme docs (themes/)', dropThemes)
  show('global voice-clip docs (ttsClips/)', dropClips)
  show('global recipe docs (recipes/)', dropRecipes)
  show('files', dropFiles)
  if (unknownFiles.length) {
    console.log(`left alone, unknown file names (${unknownFiles.length}):`)
    for (const x of unknownFiles.slice(0, 20)) console.log(`  ${x}`)
  }
  if (keepContentCaches && (clips.length || recipes.length)) console.log(`kept: global voice clips and recipes (${legacyAdventures} save(s) from before M17 may still use them)`)

  if (args.apply) {
    const writer = db.bulkWriter()
    for (const id of dropAssets) writer.delete(db.collection('assets').doc(id))
    for (const id of dropThemes) writer.delete(db.collection('themes').doc(id))
    for (const id of dropClips) writer.delete(db.collection('ttsClips').doc(id))
    for (const id of dropRecipes) writer.delete(db.collection('recipes').doc(id))
    await writer.close()
    // Files after their docs: a doc never points at a deleted file for long.
    for (let i = 0; i < dropFiles.length; i += 50) {
      await Promise.all(dropFiles.slice(i, i + 50).map((name) => bucket.file(name).delete({ ignoreNotFound: true })))
    }
    console.log('done')
  } else {
    console.log('dry run: nothing was deleted. Run again with --apply to delete the above.')
  }
} catch (err) {
  console.error(`legacy-media: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
}
