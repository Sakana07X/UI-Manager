import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempDisposableSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {confined,digest,native,put,root,run,target} from './inputs.mjs'
import {officialBundle} from './tauri.mjs'
import {verifyPayload} from './installer.mjs'
import {assertLanguagePolicy,init,prepareWizard,query} from './wizard.mjs'

// Test the actual NSIS language switch and table lookup in a silent, inert
// program. It has no install or uninstall commands. Never run setup.exe.
function probe(dir,compiler,env){
  const script=[
    'Unicode true','Name "Language probe"','OutFile "probe.exe"',
    'RequestExecutionLevel user','SilentInstall silent',
    '!include LogicLib.nsh','!include FileFunc.nsh',
    'LoadLanguageFile "${NSISDIR}\\Contrib\\Language files\\English.nlf"',
    'LoadLanguageFile "${NSISDIR}\\Contrib\\Language files\\SimpChinese.nlf"',
    'LangString LocaleName 1033 "English"','LangString LocaleName 2052 "SimpChinese"',
    'Function .onInit',
    '  ${GetParameters} $R0',
    ...init.flatMap(line=>line===query?[
      '  ${If} $R0 == ""',query,'    Pop $R0','  ${EndIf}','  Push $R0',
    ]:[line]),
    'FunctionEnd',
    'Section',
    '  FileOpen $1 "$EXEDIR\\result.txt" w',
    '  FileWrite $1 "$R0|$LANGUAGE|$(LocaleName)"',
    '  FileClose $1',
    'SectionEnd',
  ].join('\r\n')
  put(dir,'probe.nsi',script)
  const opts={cwd:dir,env,timeout:15000}
  run(compiler,['-INPUTCHARSET','UTF8','-OUTPUTCHARSET','UTF8','-V2','probe.nsi'],opts)
  const results=[]
  for(const id of [null,2052,4100,1028,3076,5124,1041,1033,2057,1036,4,0,65535]){
    run(join(dir,'probe.exe'),id===null?[]:[String(id)],opts)
    const raw=readFileSync(join(dir,'result.txt'),'utf8')
    const ui=Number(raw.split('|')[0])
    if(id!==null)assert.equal(ui,id)
    else assert.ok(ui>0&&ui<=65535)
    const outcome=ui===2052||ui===4100?'2052|SimpChinese':'1033|English'
    assert.equal(raw,ui+'|'+outcome)
    results.push({mode:id===null?'system':'fixture',ui,outcome})
  }
  return results
}

test('offline Windows NSIS: exact display language, no selector, no sticky preference',{skip:process.platform!=='win32'},()=>{
  const config=JSON.parse(readFileSync(join(native,'tauri.conf.json')))
  assert.deepEqual(config.bundle.windows.nsis.languages,['English','SimpChinese'])
  assert.equal(config.bundle.windows.nsis.displayLanguageSelector,false)
  for(const archive of ['cli-2.13.1.tgz','cli-win32-x64-msvc-2.13.1.tgz','nsis-3.13.zip','nsis_tauri_utils-0.6.1.zip'])
    assert(existsSync(confined(root,join(target,'windows-cache',archive))),'Missing local cache: '+archive)
  const base=confined(root,join(target,'polish','nsis-languages'))
  mkdirSync(base,{recursive:true})
  const tmp=mkdtempDisposableSync(join(base,'run-'))
  const dir=confined(base,tmp.path)
  try{
    const app=join(dir,'app')
    const env={...process.env,CARGO_NET_OFFLINE:'true',TEMP:dir,TMP:dir,TAURI_CONFIG:JSON.stringify({version:config.version})}
    for(const key of ['NODE_OPTIONS','NODE_PATH','NSISDIR'])delete env[key]
    // Marker-only data, deliberately not a runnable product or a release.
    const inert=Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
    put(dir,'app/ui-manager-desktop.exe',inert)
    put(dir,'app/README.txt','Inert packaging check only.\n')
    const manifest={'README.txt':digest(readFileSync(join(app,'README.txt')))}
    officialBundle({dir,env,app,manifest},'inert-setup.exe')
    const receipt=JSON.parse(readFileSync(join(dir,'tauri-bundle.json')))
    assert.equal(receipt.wizard.preprocessed,true)
    assert.ok(!existsSync(join(dir,'display-language.nsi')))
    const built=join(dir,'cargo/release')
    assert.deepEqual(readFileSync(join(built,'ui-manager-desktop.exe')),inert)
    const packed=readFileSync(join(dir,'inert-setup.exe'))
    assert.equal(digest(packed),receipt.digest)
    assert.deepEqual(readFileSync(join(dir,receipt.rawOutput)),packed)
    const seven=join(process.env.ProgramFiles,'7-Zip/7z.exe')
    run(seven,['t','inert-setup.exe'],{cwd:dir,env})
    run(seven,['x','-oinspection','inert-setup.exe'],{cwd:dir,env})
    verifyPayload(join(dir,'inspection'),['ui-manager-desktop.exe','THIRD_PARTY_NSIS.txt','README.txt'])
    assert.equal(readFileSync(join(dir,'inspection/ui-manager-desktop.exe'),'ascii'),'__TAURI_BUNDLE_TYPE_VAR_NSS')
    assert.equal(readFileSync(join(dir,'inspection/uninstall.exe'),'ascii').slice(0,2),'MZ')
    const nsi=readFileSync(join(built,'nsis/x64/installer.nsi'),'utf8')
    assertLanguagePolicy(nsi)
    for(const broken of [
      nsi.replace('Function un.onInit','Function un.onInit\n  !insertmacro MUI_UNGETLANGUAGE'),
      nsi.replace('MUI_LANGUAGE "English"','MUI_LANGUAGE "French"'),
      nsi.replace('DISPLAYLANGUAGESELECTOR "false"','DISPLAYLANGUAGESELECTOR "true"'),
      nsi.replace(query,'  Push 2052'),
      nsi.replace('StrCpy $LANGUAGE 1033','StrCpy $LANGUAGE 2052'),
      nsi+'\nReadRegStr $0 HKCU "Example" "Installer Language"',
    ])assert.throws(()=>assertLanguagePolicy(broken))
    const cli=readFileSync(join(dir,'builder/node_modules/@tauri-apps/cli-win32-x64-msvc/cli.win32-x64-msvc.node'))
    const fresh=prepareWizard('2.13.1',cli)
    assert.equal(fresh.patched,'177e4559c10dc339d58ffdb540c8543ef4f68662bffb9c1044644f6f2ee0f5c0')
    assert.equal(fresh.diff,readFileSync(join(dir,'display-language.diff'),'utf8'))
    assert.throws(()=>prepareWizard('2.13.2',cli))
    cli[cli.indexOf('Target {{installer_target}}')+64]^=1
    assert.throws(()=>prepareWizard('2.13.1',cli),/Unexpected official NSIS template/)
    const results=probe(dir,join(dir,'cargo/.tauri/nsis-3.13/Bin/makensis.exe'),env)
    const diff=confined(base,join(base,'display-language.diff'))
    if(existsSync(diff))assert.equal(readFileSync(diff,'utf8'),fresh.diff)
    else put(base,'display-language.diff',fresh.diff)
    console.log({wizard:receipt.wizard,probe:results,installed:false,uninstalled:false})
  }finally{
    assert.equal(confined(base,tmp.path),dir)
    tmp.remove()
  }
})
