/**
 * Tests installing, updating and uninstalling on Windows with real installers.
 *
 *   node scripts/update-test.mjs full <stock setup.exe> <old setup.exe> <folder with a broken update> <folder with the new version>
 *     An old version meets updates that fail in different ways, then one that works. After each,
 *     GeoView must start and still have the saved map.
 *
 *   node scripts/update-test.mjs live <old setup.exe> <new version>
 *     The old version updates itself from the published release on GitHub.
 *
 * It installs, replaces and removes GeoView for the current user, so run it on a test machine only.
 * Needs samples/sample_100k.xlsx (npm run sample).
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright-core'

const [mode, ...args] = process.argv.slice(2)
if (!(mode === 'full' && args.length === 4) && !(mode === 'live' && args.length === 2)) throw new Error('See the top of this file for what to pass')
if (process.platform !== 'win32') throw new Error('Windows only')
const versionIn = (dir) => /^version: (.+)$/m.exec(readFileSync(join(dir, 'latest.yml'), 'utf8'))[1].trim()

// Like a PC whose user name has a space and an accent, which every path on it then has too.
const home = join(mkdtempSync(join(tmpdir(), 'geoview-')), 'Tést User')
const folder = join(home, 'Programs', 'GeoView')
const program = join(folder, 'GeoView.exe')
for (const [name, value] of Object.entries({ LOCALAPPDATA: join(home, 'Local'), TEMP: join(home, 'Temp'), TMP: join(home, 'Temp') })) {
  mkdirSync(value, { recursive: true })
  process.env[name] = value
}
const profile = mkdtempSync(join(tmpdir(), 'geoview-update-'))
const logFile = join(profile, 'logs', 'main.log')
const readLog = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '')

const check = (what, ok) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`ok  ${what}`)
}

/** What the update server does: 'down', 'missing', or files from a folder, damaged if asked. */
let feed = { kind: 'down' }
const server = createServer((req, res) => {
  if (feed.kind === 'down') return req.socket.destroy()
  const file = feed.dir && join(feed.dir, basename(new URL(req.url, 'http://localhost').pathname))
  if (!file || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end()
  const bytes = readFileSync(file)
  if (feed.damaged && file.endsWith('.exe')) bytes.fill(0, 1000, 5000)
  res.writeHead(200, { 'Content-Length': bytes.length }).end(bytes)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

/** Waits until neither GeoView nor its installer is running. */
async function quiet() {
  for (let calm = 0, seconds = 0; calm < 4; seconds++) {
    const { stdout } = spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    if (seconds > 300) throw new Error(`Still running: ${stdout.match(/^"GeoView.*$/gim)}`)
    calm = /^"GeoView/im.test(stdout) ? 0 : calm + 1
    await sleep(1000)
  }
}

const powershell = (script) => spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout.trim()

/** How many of the two shortcuts exist and start the installed program. */
const shortcuts = () =>
  Number(
    powershell(`$n = 0; foreach ($f in 'Desktop', 'Programs') {
      $link = Join-Path ([Environment]::GetFolderPath($f)) 'GeoView.lnk'
      if ((Test-Path $link) -and (Test-Path -LiteralPath (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath)) { $n++ }
    }; $n`)
  )

/** /D has to come last, without quotes, even when the path has spaces. */
async function install(setup) {
  const { status } = spawnSync(resolve(setup), ['/S', `/D=${folder}`], { windowsVerbatimArguments: true })
  await quiet()
  return status === 0 && existsSync(program)
}

/** Holds one of the installed files open, as antivirus can. Returns the function that lets go. */
async function holdFile() {
  const file = join(folder, 'LICENSES.chromium.html')
  // Through the environment, so the accent in the path survives.
  const holder = spawn('powershell', ['-NoProfile', '-Command', "$f = [IO.File]::Open($env:HOLD, 'Open', 'Read', 'None'); 'held'; Start-Sleep 900"], { env: { ...process.env, HOLD: file } })
  await new Promise((done, failed) => {
    holder.stdout.once('data', done)
    holder.once('exit', () => failed(new Error('The file could not be held open')))
  })
  return () => new Promise((done) => holder.once('exit', done) && holder.kill())
}

let current
/** After a failure: ends the app without waiting for it. */
function stop() {
  try {
    current?.process().kill()
  } catch {
    // It has already ended.
  }
  current = undefined
}
/** One use of the app: start, do something, wait for the updater to write `expected` to the log, close, let any installer finish. */
async function use(expected, act) {
  const before = readLog().length
  // Started from its own folder, as the shortcuts do.
  current = await _electron.launch({ executablePath: program, cwd: join(program, '..'), args: [`--user-data-dir=${profile}`, '--enable-unsafe-swiftshader'], timeout: 60_000 })
  const page = await current.firstWindow({ timeout: 60_000 })
  page.setDefaultTimeout(60_000)
  const version = await current.evaluate(({ app }) => app.getVersion())
  await act(page)
  for (let i = 0; expected && !expected.test(readLog().slice(before)); i++) {
    if (i > 120) throw new Error(`The log never said ${expected}`)
    await sleep(1000)
  }
  const closed = current.waitForEvent('close', { timeout: 20_000 })
  await current.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
  current = undefined
  await quiet()
  return version
}

const mapIsThere = (page) => page.waitForFunction(() => document.querySelector('.filter-line')?.textContent.includes('Name 1'))

async function makeMap(page) {
  await page.waitForSelector('.welcome')
  await current.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, resolve('samples/sample_100k.xlsx'))
  await page.click('.welcome button.primary')
  await page.click('dialog .primary')
  await page.fill('section[aria-label="Name"] input[type=search]', 'Ababu')
  await page.click('.value:has(span[title="Ababu"]) input')
  await page.click('button:text-is("Save map")')
  await page.waitForFunction(() => !document.querySelector('.unsaved'))
}

const config = join(folder, 'resources', 'app-update.yml')
/** Points the installed app at the test server above instead of GitHub. */
const useTestServer = () => writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${server.address().port}\nupdaterCacheDirName: geoview-updater\n`)

const ready = (version) => new RegExp(`Update: ${version.replaceAll('.', '\\.')} is ready`)

async function full(stockSetup, oldSetup, brokenDir, newDir) {
  const newVersion = versionIn(newDir)
  const failed = /ERROR Update: /
  check('a first installer from before updates existed installs', await install(stockSetup))
  useTestServer()
  await use(null, makeMap)
  check('a newer installer runs over it by hand', await install(oldSetup))
  check('both shortcuts work', shortcuts() === 2)
  useTestServer()

  const oldVersion = await use(failed, mapIsThere)
  check(`update server down: ${oldVersion} works, with the map`, oldVersion !== newVersion)
  const stillOld = async (expected) => (await use(expected, mapIsThere)) === oldVersion && shortcuts() === 2

  feed = { kind: 'missing' }
  check('no update files on the server: the old version works', await stillOld(failed))

  feed = { kind: 'files', dir: newDir, damaged: true }
  check('damaged download: the old version works', await stillOld(/sha512 checksum mismatch/))

  feed = { kind: 'files', dir: brokenDir }
  await use(ready(versionIn(brokenDir)), mapIsThere)
  feed = { kind: 'down' }
  check('a new version that cannot start: the old version is back, with the map', await stillOld(failed))

  feed = { kind: 'files', dir: newDir }
  const letGo = await holdFile()
  await use(ready(newVersion), mapIsThere)
  feed = { kind: 'down' }
  check('a file held open during the update: the old version works, with the map', await stillOld(failed))
  await letGo()

  feed = { kind: 'files', dir: newDir }
  await use(ready(newVersion), mapIsThere)
  check(`a good update: ${newVersion} is installed, with the map`, (await use(null, mapIsThere)) === newVersion)
  check('both shortcuts work after the update', shortcuts() === 2)
  check('the old version is cleaned up', !existsSync(`${folder}.previous`))

  spawnSync(join(folder, 'Uninstall GeoView.exe'), ['/S'])
  for (let i = 0; i < 60 && existsSync(program); i++) await sleep(1000)
  await quiet()
  check('uninstalling removes the program and its shortcuts', !existsSync(program) && shortcuts() === 0)
}

async function live(oldSetup, newVersion) {
  check('the old version installs', await install(oldSetup))
  // Not looking at GitHub yet, or the update could already arrive while the map is being made.
  const github = readFileSync(config)
  useTestServer()
  await use(null, makeMap)
  writeFileSync(config, github)
  // GitHub can take a few minutes to show a new release everywhere.
  for (let attempt = 1; ; attempt++) {
    try {
      await use(ready(newVersion), mapIsThere)
      break
    } catch (e) {
      if (attempt === 3) throw e
      console.log('    not offered yet, trying again')
      stop()
      await quiet()
    }
  }
  check(`${newVersion} was downloaded from GitHub and installed, with the map`, (await use(null, mapIsThere)) === newVersion)
  check('both shortcuts work after the update', shortcuts() === 2)
}

try {
  await (mode === 'full' ? full(...args) : live(...args))
  console.log('Update test passed')
} catch (e) {
  console.error(e)
  console.error(`--- app log ---\n${readLog()}`)
  stop()
  process.exitCode = 1
}
server.closeAllConnections()
server.close()
