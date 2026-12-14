import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

const executablePath = [
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))

async function bundle() {
  const result = await build({
    configFile: false, plugins: [vue()], logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, cssCodeSplit: false, lib: {
      entry: join(import.meta.dirname, 'motion.fixture.ts'), formats: ['iife'], name: 'MotionFixture',
    } },
  })
  const output = (Array.isArray(result) ? result[0] : result).output
  const css = output.find(entry => entry.fileName.endsWith('.css')).source
  const js = output.find(entry => entry.type === 'chunk').code
  return { css, js }
}

async function exercise(browser, bundle, width, reducedMotion) {
  const page = await browser.newPage({ viewport: {width, height: 900}, reducedMotion })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(5000)
  try {
    await page.setContent('<!doctype html><html lang="en"><title>Motion</title><main id="app"></main></html>')
    await page.addStyleTag({content: bundle.css})
    await page.evaluate(() => {
      window.transitions = []
      document.addEventListener('transitionrun', event => window.transitions.push(event.propertyName))
    })
    await page.addScriptTag({content: bundle.js})
    assert.deepEqual(errors, [])
    const button = name => page.getByRole('button', {name, exact: true})
    const focused = () => page.evaluate(() => document.activeElement.textContent.trim())
    const settle = () => page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      for (let i = 0; i < 3; i++) {
        await frame()
        await frame()
        await Promise.allSettled(document.getAnimations().map(animation => animation.finished))
      }
    })
    const instant = reducedMotion === 'reduce'
    const rows = page.getByRole('listitem')
    assert.equal(await rows.count(), 10)
    const delays = await rows.evaluateAll(elements => elements.map(el => el.style.getPropertyValue('--uim-delay')))
    assert.deepEqual(delays.slice(-3), ['280ms', '300ms', '300ms'])
    const initial = await page.locator('#filters').evaluate(el => getComputedStyle(el).transitionDuration)
    assert.equal(initial === '0s', instant)
    await button('Filters').focus()
    await page.keyboard.press('Tab')
    assert.equal(await focused(), 'Hint')
    await button('Filters').press('Space')
    await settle()
    await page.keyboard.press('Tab')
    assert.equal(await focused(), 'Apply filters')
    await page.keyboard.press('Enter')
    assert.equal(await focused(), 'Filters')
    assert.equal(await page.locator('#filters').evaluate(el => el.inert), true)
    await button('Hint').press('Enter')
    await button('Hint').press('Space')
    await button('Hint').press('Enter')
    await settle()
    assert.equal(await page.getByRole('status').count(), 1)
    assert.equal(await page.locator('.uim-presence').count(), 1)
    await button('Hint').press('Space')
    await settle()
    assert.equal(await page.locator('.uim-presence').count(), 0)
    await button('Next').press('Enter')
    await settle()
    assert.equal(await button('Step 2').count(), 3)
    await button('Back').press('Enter')
    await settle()
    assert.equal(await button('Step 1').count(), 3)
    assert.equal(await page.locator('[data-strategy="spatial"]').getAttribute('data-dir'), 'backward')
    const first = await rows.first().elementHandle()
    await button('Reverse').press('Enter')
    assert.equal(await rows.last().evaluate((el, old) => el === old, first), true)
    await button('Page').press('Enter')
    assert.ok(await rows.evaluateAll(els => els.every(el => el.style.getPropertyValue('--uim-delay') === '0ms')))
    assert.equal(await page.locator('.uim-item-enter-active').count(), 0)
    await button('Disable motion').press('Enter')
    await button('Filters').press('Space')
    await button('Next').press('Enter')
    await settle()
    assert.equal(await page.locator('#filters').evaluate(el => getComputedStyle(el).transitionDuration), '0s')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const recorded = await page.evaluate(() => window.transitions)
    if (instant) assert.deepEqual(recorded, [])
    else assert.ok(recorded.includes('opacity') && recorded.includes('transform'))
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

test('public motion entry: production build, keyboard, rapid reversal, list identity and reduced motion', async t => {
  const code = await bundle()
  const browser = await chromium.launch({headless: true, executablePath})
  try {
    for (const width of [375, 768, 1280]) {
      for (const preference of ['no-preference', 'reduce']) {
        await t.test(width + 'px ' + preference, () => exercise(browser, code, width, preference))
      }
    }
  } finally {
    await browser.close()
  }
})
