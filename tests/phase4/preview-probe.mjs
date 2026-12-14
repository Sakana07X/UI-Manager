// Disposable bridge test only. No project argument, path picker, shell or project startup scripts.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {appendFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createServer} from 'vite'
import {endpoint, fixture, repo} from '../../packages/target-vue3/test/preview.fixture.mjs'

const args = process.argv.slice(2)
assert(args.length === 0 || (args.length === 1 && args[0] === '--cargo'))
let cleanup,server
try {
  const {root:workspace,home,config}=fixture({after:fn=>{cleanup=fn}},'history','dev-fixture',true)
  if (args[0] === '--cargo') {
    // Only the hidden native harness exercises these ordinary same-origin controls.
    // Standalone browser tests and manual fixture sessions never run these actions.
    writeFileSync(join(workspace,'fixture.txt'),'UI Manager preview fixture\n',{flag:'wx'})
    appendFileSync(join(workspace,'src/main.js'),[
      '',
      "if (standalone && location.hostname === '127.0.0.1' && location.pathname === '/inbox') {",
      "  setTimeout(() => window.open('/preview-popup','_blank'),850)",
      "  setTimeout(() => {",
      "    const download = document.createElement('a')",
      "    download.href = '/fixture.txt'",
      "    download.download = 'fixture.txt'",
      "    download.click()",
      "  },1200)",
      "  setTimeout(() => location.assign('/preview-other'),2000)",
      "}",
    ].join('\n'))
  }
  server=await createServer(config)
  await server.listen()
  const {port,address}=server.httpServer.address()
  assert.equal(address,'127.0.0.1')
  const info=await (await fetch('http://127.0.0.1:'+port+endpoint,{redirect:'error'})).json()
  assert.equal(info.pages[0].id,'inbox')
  console.log(JSON.stringify({workspace,home,port,pageId:'inbox',slot:'messages',routing:info.routing,session:info.session}))
  if (args[0] === '--cargo') {
    const child=spawn('cargo',[
      'test','--release','--offline','--locked','--manifest-path','apps/desktop/src-tauri/Cargo.toml',
      'project::preview::tests::live','--','--ignored','--exact','--nocapture',
    ],{
      cwd:repo,shell:false,windowsHide:true,timeout:180000,stdio:['ignore','inherit','inherit'],
      env:{...process.env,UI_MANAGER_LIVE_TEST_PATH:workspace,UI_MANAGER_LIVE_TEST_PORT:String(port),UI_MANAGER_HOME:home},
    })
    const exit=await new Promise((done,fail)=>{child.once('error',fail);child.once('exit',done)})
    assert.equal(exit,0,'Native preview probe failed')
  } else {
    await new Promise(done=>{
      const timeout=setTimeout(stop,180000)
      function stop(){clearTimeout(timeout);process.stdin.pause();done()}
      process.once('SIGINT',stop)
      process.once('SIGTERM',stop)
      process.stdin.once('end',stop)
      process.stdin.on('data',line=>{if(String(line).trim()==='stop')stop()})
    })
  }
} finally {
  await server?.close()
  await cleanup?.()
}
