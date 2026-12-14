import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

export async function withBrowser(run){
  const installed=[process.env.UI_MANAGER_BROWSER,
    join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
    join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),
  ].find(path=>path&&existsSync(path))
  const browser=await chromium.launch({headless:true,executablePath:installed})
  try{
    const errors=[]
    const page=await browser.newPage({viewport:{width:1280,height:840},reducedMotion:'reduce',serviceWorkers:'block'})
    page.setDefaultTimeout(5000)
    page.on('pageerror',error=>errors.push(error.message))
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
    await page.route('**/*',route=>{
      errors.push('Unexpected resource request: '+new URL(route.request().url()).protocol)
      return route.abort()
    })
    try{await run(page)}
    catch(error){if(errors.length)throw new Error(errors.join('; '),{cause:error});throw error}
    assert.deepEqual(errors,[],'Unexpected requests or browser errors: '+errors.join(' / '))
  }finally{await browser.close()}
}
