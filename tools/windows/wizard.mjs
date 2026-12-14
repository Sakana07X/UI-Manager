// Official installer.nsi is embedded in the signed Windows CLI. Match that
// exact source, not a moving upstream revision. Tauri still renders its own
// includes, stamps NSS, compiles once and restores the host after bundling.
import assert from 'node:assert/strict'
import {readFileSync,unlinkSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {confined,digest,put,run} from './inputs.mjs'

const original='8c90da334e5bc07a49dbdd3fe5ee6ddb298dbbf8dcc377fb52252c610558a345'
const eol='\r\n'
export const query="  System::Call 'kernel32::GetUserDefaultUILanguage() i.s'"
// NSIS normally retries using only PRIMARYLANGID, which also maps zh-Hant
// to SimpChinese. Explicitly recognize only zh-CN and zh-SG. Set the fallback
// before the first page; never inherit a previous install's language.
export const init=[
  '  Push $0',
  query,
  '  Pop $0',
  '  IntOp $0 $0 & 0xffff',
  '  StrCpy $LANGUAGE 1033',
  '  ${If} $0 = 2052',
  '  ${OrIf} $0 = 4100',
  '    StrCpy $LANGUAGE 2052',
  '  ${EndIf}',
  '  Pop $0',
]
const changes=[
  [[
    '; Define registry key to store installer language',
    '!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"',
    '!define MUI_LANGDLL_REGISTRY_KEY "${MANUPRODUCTKEY}"',
    '!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"',
  ],[]],
  [['!insertmacro MUI_RESERVEFILE_LANGDLL'],[]],
  [['Function .onInit'],['Function .onInit',...init]],
  [[
    '  !if "${DISPLAYLANGUAGESELECTOR}" == "true"',
    '    !insertmacro MUI_LANGDLL_DISPLAY',
    '  !endif',
  ],[]],
  [['Function un.onInit'],['Function un.onInit',...init]],
  [['  !insertmacro MUI_UNGETLANGUAGE'],[]],
  [[
    '    ; Clear the install language from registry',
    '    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"',
  ],[]],
]
export function prepareWizard(version,bytes){
  assert.equal(version,'2.13.1')
  const start='Target {{installer_target}}'
  const tail='Function un.SkipIfPassive'
  const end='FunctionEnd'
  const a=bytes.indexOf(start),b=bytes.indexOf(tail),c=bytes.indexOf(end,b)
  assert(a>=0 && a===bytes.lastIndexOf(start) && b>a && b===bytes.lastIndexOf(tail) && c>b,'Missing or ambiguous Tauri template')
  const raw=bytes.subarray(a,c+end.length)
  assert.equal(digest(raw),original,'Unexpected official NSIS template')
  const source=raw.toString('utf8')
  let transformed='',offset=0,delta=0
  const diff=['--- installer.nsi','+++ display-language.nsi']
  for(const [oldLines,newLines] of changes){
    const old=oldLines.join(eol)+eol
    const at=source.indexOf(old)
    assert(at>=offset && at===source.lastIndexOf(old) && source.slice(at-2,at)===eol,'Unexpected NSIS language block')
    transformed+=source.slice(offset,at)+(newLines.length?newLines.join(eol)+eol:'')
    const line=source.slice(0,at).split(eol).length
    diff.push('@@ -'+line+','+oldLines.length+' +'+(line+delta-(newLines.length?0:1))+','+newLines.length+' @@',
      ...oldLines.map(line=>'-'+line),...newLines.map(line=>'+'+line))
    offset=at+old.length
    delta+=newLines.length-oldLines.length
  }
  transformed+=source.slice(offset)
  assert.equal(digest(transformed),'177e4559c10dc339d58ffdb540c8543ef4f68662bffb9c1044644f6f2ee0f5c0','Unexpected NSIS language delta')
  return {template:transformed,diff:diff.join('\n')+'\n',original,patched:digest(transformed)}
}
function callbacks(text){
  const parts=[...text.matchAll(/^\s*Function (?:un\.)?\.?onInit\s*\n([\s\S]*?)^\s*FunctionEnd\b/gm)]
  assert.equal(parts.length,2,'Installer and uninstaller init required')
  return parts.map(m=>m[1].trim().replaceAll('\r',''))
}
export function assertLanguagePolicy(nsi){
  const lang=[...nsi.matchAll(/^\s*!insertmacro MUI_LANGUAGE "([^"]+)"/gm)].map(m=>m[1])
  assert.deepEqual(lang,['English','SimpChinese'])
  assert.match(nsi,/^!define DISPLAYLANGUAGESELECTOR "false"\s*$/m)
  assert.match(nsi,/^Function \.onInit\s*$/m)
  assert.match(nsi,/^Function un\.onInit\s*$/m)
  for(const block of callbacks(nsi))assert(block.startsWith(init.join('\n').trim()+'\n'),'Early UI language rule missing')
  assert.doesNotMatch(nsi,/MUI_.*LANGDLL|MUI_UNGETLANGUAGE|Installer Language|LangDLL::/i)
  assert.equal((nsi.match(/^\s*StrCpy \$LANGUAGE\b/gmi)??[]).length,4)
  return lang
}
export function verifyLanguagePolicy(built,nsi){
  const languages=assertLanguagePolicy(nsi)
  const script=join(built,'nsis/x64')
  const compiler=confined(dirname(built),join(dirname(built),'.tauri/nsis-3.13/Bin/makensis.exe'))
  const env={...process.env}
  delete env.NSISDIR
  // -PPO prints !addplugindir rather than applying it. Make the same
  // verified plugin visible in the scratch compiler's standard lookup path
  // for the preprocessing pass only. Never touch a host NSIS installation.
  const cache=confined(dirname(built),join(dirname(built),'.tauri'))
  const file='nsis-3.13/Plugins/x86-unicode/nsis_tauri_utils.dll'
  const plugin=readFileSync(confined(cache,join(cache,'NSIS-plugins/nsis_tauri_utils-0.6.1/Plugins/x86-unicode/nsis_tauri_utils.dll')))
  assert.equal(digest(plugin),'fc918620b9b0cf5166bf2d341e961c60a10b27161f668225e6bff41e5371a8b9')
  let expanded
  put(cache,file,plugin)
  try{
    expanded=run(compiler,['-INPUTCHARSET','UTF8','-OUTPUTCHARSET','UTF8','-PPO','installer.nsi'],{cwd:script,env})
  }finally{unlinkSync(confined(cache,join(cache,file)))}
  assert.doesNotMatch(expanded,/LangDLL::|Installer Language|RegistryLanguage/i)
  for(const block of callbacks(expanded)){
    assert.match(block,/GetUserDefaultUILanguage/)
    assert.equal((block.match(/StrCpy\s+\$LANGUAGE\s+1033/gi)??[]).length,1)
    assert.equal((block.match(/StrCpy\s+\$LANGUAGE\s+2052/gi)??[]).length,1)
  }
  for(const [lang,installed,uninstall] of [
    ['English',/LangString alreadyInstalled .*Already Installed/,/LangString uninstallApp .*Uninstall/],
    ['SimpChinese',/LangString alreadyInstalled .*已安装/,/LangString uninstallApp .*卸载/],
  ]){
    assert(nsi.split(/\r?\n/).some(line=>line.trim().startsWith('!include "') && line.endsWith(lang+'.nsh"')))
    const strings=readFileSync(join(script,lang+'.nsh'),'utf8')
    assert.match(strings,installed)
    assert.match(strings,uninstall)
  }
  return {languages,displayLanguageSelector:false,source:'GetUserDefaultUILanguage',
    simplifiedChinese:[2052,4100],fallback:'English',languagePreference:false,preprocessed:true}
}
