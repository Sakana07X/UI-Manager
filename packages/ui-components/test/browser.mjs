import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { chromium } from 'playwright-core'

const executablePath = [
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe')
].find(file => file && existsSync(file))
if (!executablePath) throw new Error('Set UI_MANAGER_BROWSER to a local Chromium executable')

// Build an independent consumer, not a compiler mock. Keep the production output in memory.
const bundle = await build({
  root: resolve(import.meta.dirname, '..'),
  configFile: false, plugins: [vue()], logLevel: 'error',
  build: { write: false, modulePreload: false, rollupOptions: { input: join(import.meta.dirname, 'main.ts') } }
})
const files = new Map(bundle.output.map(asset => ['/' + asset.fileName, asset]))
const entry = bundle.output.find(file => file.isEntry)
const css = bundle.output.filter(file => file.fileName.endsWith('.css'))
const html = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  css.map(file => '<link rel="stylesheet" href="/' + file.fileName + '">').join('') +
  '</head><body><div id="app"></div><script type="module" src="/' + entry.fileName + '"></script></body></html>'
const server = createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }).end(html)
    return
  }
  const file = files.get(req.url)
  if (!file) { res.writeHead(404).end(); return }
  const js = file.type === 'chunk'
  res.writeHead(200, { 'Content-Type': js ? 'text/javascript' : 'text/css' }).end(js ? file.code : file.source)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
let browser
try {
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(3500)
  await page.goto(url)
  const host = id => page.locator('#ui-' + id + ' > .host')
  const trigger = (id, action) => page.locator('#ui-' + id + ' > [data-trigger="' + action + '"]')
  const focus = value => value.evaluate(node => node === document.activeElement)
  const expect = async (locator, attr, value) => assert.equal(await locator.getAttribute(attr), value)
  await page.locator('#ui-button .uic-button').waitFor()
  assert.equal(await page.locator('main > section').count(), 22)
  assert.equal(await page.getByRole('img', { name: 'Complete' }).count(), 1)
  assert.equal(await page.locator('svg.uic-icon[aria-hidden="true"]').count(), 1)
  await page.getByRole('button', { name: 'Local action' }).click()
  assert.equal(await page.locator('#clicks').textContent(), '1')
  assert.equal(await page.locator('meter').count(), 1)
  const action = host('button').getByRole('button')
  await action.press('Space')
  assert.equal(await page.locator('#clicks').textContent(), '2')
  await trigger('button', 'loading').click()
  assert.ok(await action.isDisabled())
  await expect(action, 'aria-busy', 'true')
  await trigger('button', 'success').click()
  assert.match(await action.textContent(), /已完成/)
  console.log('Explicit replacement + addition, named icon, busy guard and success status passed')

  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 820 })
    for (const theme of ['light','dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      await trigger('table', 'long').click()
      await trigger('card', 'long').click()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    }
    for (const id of ['dialog','drawer','alert-dialog']) {
      const button = trigger(id, 'open')
      await button.press('Enter')
      const overlay = host(id).locator('dialog')
      await overlay.waitFor()
      assert.ok(await overlay.evaluate(d => d.matches(':modal') && d.contains(document.activeElement)))
      if (id === 'alert-dialog') assert.ok(await focus(overlay.getByRole('button', { name: '取消' })))
      if (id === 'drawer') {
        await overlay.evaluate(d => Promise.all(d.getAnimations().map(animation => animation.finished)))
        const box = await overlay.boundingBox()
        if (width < 640) assert.ok(Math.abs(box.width - width) < 2 && Math.abs(box.height + box.y - 820) < 2)
        else assert.ok(box.width < width && Math.abs(box.x + box.width - width) < 2)
      }
      await page.keyboard.press('Escape')
      await overlay.waitFor({ state: 'hidden' })
      assert.ok(await focus(button), 'focus not restored from ' + id)
    }
    console.log(width + 'px: both themes, modal focus/return, Escape and drawer placement passed')
  }

  await trigger('alert-dialog','open').click()
  await host('alert-dialog').getByRole('button', {name:'确认'}).click()
  assert.equal(await page.locator('#decisions').textContent(), 'confirm')
  await trigger('button-group','disabled').click()
  await host('button-group').getByRole('radio').first().press('ArrowRight')
  await expect(host('button-group').getByRole('radio').last(), 'aria-checked', 'true')
  const tabs = host('tabs').getByRole('tab')
  await tabs.first().press('End')
  await expect(tabs.last(),'aria-selected','true')
  assert.ok(await focus(tabs.last()))
  await page.keyboard.press('ArrowRight')
  assert.ok(await focus(tabs.first()))
  assert.equal(await host('tabs').getByRole('tabpanel').count(), 1)
  await host('accordion').getByRole('button').last().press('Space')
  await expect(host('accordion').getByRole('button').last(), 'aria-expanded', 'true')
  const hint = host('tooltip')
  await hint.getByRole('button').focus()
  await hint.getByRole('tooltip').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await hint.getByRole('tooltip').count(), 0)
  await host('pagination').getByRole('button').last().press('Enter')
  assert.ok(await host('pagination').getByRole('button').last().isDisabled())
  assert.equal(await host('breadcrumbs').locator('[aria-current="page"]').count(), 1)
  console.log('Arrow navigation, disabled skip, tabs, accordion, tooltip, breadcrumbs and pagination passed')

  const field = host('input').getByLabel('订单编号')
  await field.fill('A102')
  assert.equal(await field.inputValue(),'A102')
  await trigger('input','error').click()
  await expect(field,'aria-invalid','true')
  assert.equal(await field.evaluate(el => document.getElementById(el.getAttribute('aria-describedby')).textContent), '请输入完整编号。')
  await host('textarea').locator('textarea').fill('hello')
  assert.match(await host('textarea').textContent(),/5 \/ 80/)
  const select = host('select').getByRole('combobox')
  await select.selectOption('done')
  assert.equal(await select.inputValue(), 'done')
  await trigger('checkbox','mixed').click()
  assert.ok(await host('checkbox').getByRole('checkbox').evaluate(el => el.indeterminate))
  await host('toggle').getByRole('switch').press('Space')
  assert.ok(await host('toggle').getByRole('switch').isChecked())
  await host('radio-group').getByRole('radio').first().press('ArrowRight')
  assert.ok(await host('radio-group').getByRole('radio').nth(1).isChecked())
  await host('range').getByRole('slider').press('Home')
  assert.equal(await host('range').getByRole('slider').inputValue(), '0')
  await trigger('progress','success').click()
  assert.equal(await host('progress').locator('progress').evaluate(el => el.value),100)
  await host('alert').getByRole('button').press('Enter')
  assert.ok(await host('alert').locator('.uic-alert').isHidden())
  console.log('Named input, description, textarea, select, checkbox, switch, radios, range, progress and dismissal passed')

  await trigger('table','reset').click()
  const table = host('table').getByRole('table')
  await table.getByRole('button').first().press('Space')
  await expect(table.getByRole('columnheader').first(),'aria-sort','ascending')
  assert.equal((await table.getByRole('cell').first().textContent()).trim(), 'A101')
  await trigger('table','empty').click()
  assert.match(await table.textContent(), /暂无数据/)
  await trigger('toast','stack').click()
  const toast = host('toast').getByRole('button')
  await toast.first().press('Enter')
  assert.equal(await toast.count(),1)
  assert.ok(await focus(toast.first()))
  await toast.first().press('Space')
  assert.ok(await focus(trigger('toast','stack')))
  await page.emulateMedia({reducedMotion:'reduce'})
  await trigger('table','loading').click()
  await trigger('button','loading').click()
  await trigger('drawer','open').click()
  await host('drawer').locator('dialog').waitFor()
  assert.equal(await page.evaluate(() => document.getAnimations().filter(x => x.playState === 'running').length),0)
  await page.keyboard.press('Escape')
  assert.deepEqual(errors,[])
  console.log('Sort, empty, skeleton, stacked toast return and reduced motion passed')
} finally {
  await browser?.close()
  server.close()
}
