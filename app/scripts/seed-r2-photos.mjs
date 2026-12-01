import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readPhotoPath } from '../supabase/functions/photo/serve.mjs'

const ACCOUNT = '4f14bbf5a2ea999d810f6cc5c4189129'
const BUCKET = 'moraplates-photos'
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const COPY_CONCURRENCY = 4
const MIME_BY_EXTENSION = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp'],
])
const DEFAULT_WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url))
const USAGE = 'Usage: node scripts/seed-r2-photos.mjs <private-photos-manifest.json> [--copy] [--wrangler <wrangler.js>]'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

class SeedError extends Error {}

function isValidPath(path) {
  if (typeof path !== 'string') return false
  const url = new URL('https://moraplates.live/api/photo')
  url.searchParams.set('path', path)
  return readPhotoPath(url) === path
}

function hasImageSignature(bytes, mime) {
  if (mime === 'image/jpeg') return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
  if (mime === 'image/png') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
}

async function readVerifiedPhoto(root, photo, number) {
  try {
    const file = await realpath(join(root, photo.path))
    const inside = relative(root, file)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error()
    const info = await stat(file)
    if (!info.isFile() || info.size !== photo.bytes) throw new Error()
    const bytes = await readFile(file)
    if (bytes.length !== photo.bytes || sha256(bytes) !== photo.sha256 || !hasImageSignature(bytes, photo.mime)) throw new Error()
    return bytes
  } catch {
    throw new SeedError(`Backup bytes, type or checksum failed verification for manifest record ${number}.`)
  }
}

async function verifyBackup(manifestPath) {
  let manifest, root
  try {
    manifest = JSON.parse((await readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, ''))
    root = await realpath(join(dirname(manifestPath), 'objects'))
  } catch {
    throw new SeedError('The backup manifest or its objects directory could not be read.')
  }
  if (manifest?.formatVersion !== 1 || manifest.bucket !== 'photos' || !Array.isArray(manifest.objects)
    || !manifest.objects.length || manifest.totalObjects !== manifest.objects.length || !Number.isSafeInteger(manifest.totalBytes)) {
    throw new SeedError('The backup manifest format or object count is invalid.')
  }

  let total = 0
  const paths = new Set()
  for (const [index, photo] of manifest.objects.entries()) {
    const number = index + 1
    if (!isValidPath(photo?.path) || photo.mime !== MIME_BY_EXTENSION.get(extname(photo.path).toLowerCase())
      || !Number.isSafeInteger(photo.bytes) || photo.bytes < 1 || photo.bytes > MAX_PHOTO_BYTES
      || typeof photo.sourceVersion !== 'string' || !/^[a-f0-9]{32}$/.test(photo.sourceVersion)
      || typeof photo.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(photo.sha256)) {
      throw new SeedError(`Invalid metadata in manifest record ${number}.`)
    }
    const canonicalPath = process.platform === 'win32' ? photo.path.toLowerCase() : photo.path
    if (paths.has(canonicalPath)) throw new SeedError(`Duplicate object in manifest record ${number}.`)
    paths.add(canonicalPath)
    await readVerifiedPhoto(root, photo, number)
    total += photo.bytes
  }
  if (total !== manifest.totalBytes) throw new SeedError('The backup manifest total byte count does not match its objects.')
  return { root, photos: manifest.objects, total }
}

function runWrangler(wrangler, config, args, input) {
  return new Promise((done, reject) => {
    const child = execFile(process.execPath, [wrangler, ...args, '--config', config], {
      cwd: dirname(config),
      windowsHide: true,
      timeout: 60_000,
      maxBuffer: MAX_PHOTO_BYTES + 64 * 1024,
      encoding: 'buffer',
      env: {
        ...process.env,
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_WRITE_LOGS: 'false',
        // The privacy commands report their state at Wrangler's log level.
        // Keep object operations quiet so readback stays a binary stream.
        WRANGLER_LOG: args[1] === 'object' ? 'info' : 'log',
      },
    }, (error, stdout) => error ? reject(new Error('Wrangler failed')) : done(stdout))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

async function confirmPrivateBucket(run) {
  try {
    const devUrl = await run(['r2', 'bucket', 'dev-url', 'get', BUCKET])
    const domains = await run(['r2', 'bucket', 'domain', 'list', BUCKET])
    if (devUrl.toString().includes('Public access via the r2.dev URL is disabled.')
      && domains.toString().includes('There are no custom domains connected to this bucket.')) return
  } catch {
    // Only proceed when Wrangler can confirm both privacy settings.
  }
  throw new SeedError('Bucket privacy could not be confirmed. No uploads started.')
}

async function copyPhoto(run, photo, bytes, number) {
  const key = `${BUCKET}/${photo.sourceVersion}/${photo.path}`
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await run(['r2', 'object', 'put', key, '--remote', '--content-type', photo.mime, '--pipe'], bytes)
      const copied = await run(['r2', 'object', 'get', key, '--remote', '--pipe'])
      if (copied.length === photo.bytes && sha256(copied) === photo.sha256) return
    } catch {
      // Retry the same immutable version key once after a transient failure.
    }
    if (attempt === 1) await delay(1_000)
  }
  throw new SeedError(`Copy or readback verification failed for manifest record ${number}. Some objects may already have been copied.`)
}

async function copyBackup({ root, photos }, wrangler) {
  if (!(await stat(wrangler).catch(() => null))?.isFile()) throw new SeedError('Wrangler was not found. Install dependencies or supply --wrangler.')
  const dir = await mkdtemp(join(tmpdir(), 'moraplates-photo-seed-'))
  const config = join(dir, 'wrangler.json')
  try {
    await writeFile(config, JSON.stringify({ account_id: ACCOUNT, send_metrics: false }), { flag: 'wx', mode: 0o600 })
    const run = (args, bytes) => runWrangler(wrangler, config, args, bytes)
    await confirmPrivateBucket(run)

    for (let offset = 0; offset < photos.length; offset += COPY_CONCURRENCY) {
      const batch = photos.slice(offset, offset + COPY_CONCURRENCY)
      const results = await Promise.allSettled(batch.map(async (photo, index) => {
        const number = offset + index + 1
        // Recheck those exact bytes before piping them through Wrangler.
        const bytes = await readVerifiedPhoto(root, photo, number)
        await copyPhoto(run, photo, bytes, number)
      }))
      const failed = results.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
      const verified = offset + batch.length
      if (Math.floor(verified / 10) > Math.floor(offset / 10) || verified === photos.length) {
        console.log(`Copied and verified ${verified}/${photos.length} objects.`)
      }
    }
  } finally {
    await rm(config, { force: true })
    await rmdir(dir).catch(error => { if (error.code !== 'ENOTEMPTY') throw error })
  }
}

async function main() {
  let args
  try {
    args = parseArgs({
      options: { copy: { type: 'boolean' }, wrangler: { type: 'string' }, help: { type: 'boolean' } },
      allowPositionals: true,
    })
  } catch {
    throw new SeedError(USAGE)
  }
  if (args.values.help) return console.log(USAGE)
  if (args.positionals.length !== 1) throw new SeedError(USAGE)

  const backup = await verifyBackup(resolve(args.positionals[0]))
  console.log(`Verified ${backup.photos.length} backup objects and ${backup.total} bytes locally.`)
  if (!args.values.copy) return console.log('Local preflight complete. No R2 operations were run.')
  await copyBackup(backup, resolve(args.values.wrangler ?? DEFAULT_WRANGLER))
}

main().catch(error => {
  // Filesystem and child-process errors may contain private filenames or arguments.
  console.error(error instanceof SeedError ? error.message : 'Photo seeding failed unexpectedly.')
  process.exitCode = 1
})
