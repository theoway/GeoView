/**
 * Starts a packaged GeoView and checks that the main path works: import, filter, draw, export,
 * save, and reopen. Used by the Windows build on GitHub; works on a Mac build too.
 *
 *   node scripts/smoke.mjs <path to the GeoView program> [extra program arguments]
 *
 * Needs samples/sample_100k.xlsx (npm run sample). Leaves screenshots in smoke/.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

const [program, ...extraArgs] = process.argv.slice(2)
if (!program) throw new Error('Give the path to the GeoView program')
const sample = resolve('samples/sample_100k.xlsx')
const out = resolve('smoke')
rmSync(out, { recursive: true, force: true })
mkdirSync(out)
// A profile of its own, so the test never touches real saved maps.
const profile = mkdtempSync(join(tmpdir(), 'geoview-smoke-'))

const check = (what, ok) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`ok  ${what}`)
}

async function start() {
  const app = await _electron.launch({ executablePath: resolve(program), args: [`--user-data-dir=${profile}`, ...extraArgs], timeout: 60_000 })
  const page = await app.firstWindow({ timeout: 60_000 })
  page.setDefaultTimeout(30_000)
  page.on('console', (m) => m.type() === 'error' && console.log(`    [window] ${m.text().slice(0, 300)}`))
  page.on('pageerror', (e) => console.log(`    [window] ${e.message}`))
  return { app, page }
}

/** Closes like a user would, so the "unsaved changes" question gets its chance to appear. */
async function close(app) {
  const closed = app.waitForEvent('close', { timeout: 20_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
}

async function run() {
  let { app, page } = await start()
  current = { app, page }
  await page.waitForSelector('.welcome')
  check('the installed program starts', await app.evaluate(({ app }) => app.isPackaged))

  // The system file windows cannot be clicked by a script; answer them instead.
  const picture = join(out, 'export.png')
  await app.evaluate(({ dialog }, [open, save]) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [open] })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: save })
  }, [sample, picture])

  await page.click('.welcome button.primary')
  await page.waitForSelector('dialog', { timeout: 120_000 })
  const summary = await page.innerText('dialog')
  check('100,000 rows are imported, 5 bad rows skipped', summary.includes('99,995 rows loaded · 5 rows skipped'))
  await page.click('dialog .primary')

  await page.fill('section[aria-label="Name"] input[type=search]', 'Ababu')
  await page.click('.value:has(span[title="Ababu"]) input')
  await page.waitForFunction(() => !document.querySelector('.status')?.textContent.includes('Showing 0 '))
  await page.waitForTimeout(5000)
  await page.screenshot({ path: join(out, 'map.png') })

  await page.click('.export > button')
  await page.click('.export [role=menuitem]:text-is("PNG")')
  await page.waitForSelector('.toast', { timeout: 60_000 })
  console.log(`    export said: ${await page.innerText('.toast')}`)
  const bars = await page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(data)).blob())
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    // The first name shown is blue. Look at the upper part only, away from the legend.
    const { data: px } = ctx.getImageData(0, 0, image.width, Math.floor(image.height * 0.7))
    let blue = 0
    for (let i = 0; i < px.length; i += 4) if (px[i] < 110 && px[i + 2] > 150 && px[i + 2] - px[i] > 90) blue++
    return blue
  }, `data:image/png;base64,${readFileSync(picture).toString('base64')}`)
  check('the exported picture shows the bars', bars > 500)

  await page.click('button:text-is("Save map")')
  await page.waitForFunction(() => !document.querySelector('.unsaved'))
  await close(app)

  ;({ app, page } = await start())
  current = { app, page }
  await page.waitForFunction(() => document.querySelector('.filter-line')?.textContent.includes('Name 1'))
  check('the saved map opens again after a restart', true)
  await close(app)
}

let current
try {
  await run()
  console.log('Smoke test passed')
} catch (e) {
  await current?.page.screenshot({ path: join(out, 'failure.png') }).catch(() => {})
  console.error(e)
  try {
    console.error(`--- app log ---\n${readFileSync(join(profile, 'logs', 'main.log'), 'utf8')}`)
  } catch {
    console.error('The app wrote no log.')
  }
  current?.app.process().kill()
  process.exitCode = 1
}
