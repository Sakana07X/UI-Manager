import {posix} from 'node:path'
import {babelParse, compileTemplate, parse, type SFCDescriptor} from '@vue/compiler-sfc'
import ts from 'typescript'
import { readFileSync, existsSync, readdirSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { ErrorCodes, NodeTypes, type ElementNode } from '@vue/compiler-dom'
import { attr, binding, fixes, inspect, type Finding } from './ast.js'
import { pageLayout } from './layout.js'
import { digest, exclusive, inside, rejectRetiredLock, stamped } from './files.js'
import { adoptionManifest, type Page, slotIds, sourceFolder, type Project, vueView } from './model.js'

class DynamicSlotError extends Error {
  constructor(readonly offset:number) { super('Dynamic slot needs manual binding') }
}

function boundSlots(root: ElementNode) {
  const result: string[] = []
  for (const child of root.children) {
    if (child.type !== NodeTypes.ELEMENT) continue
    const slot = child.props.find(p => p.type === NodeTypes.DIRECTIVE && p.name === 'slot')
    if (slot?.type === NodeTypes.DIRECTIVE && slot.arg?.type === NodeTypes.SIMPLE_EXPRESSION) {
      if (!slot.arg.isStatic) throw new DynamicSlotError(slot.loc.start.offset)
      result.push(slot.arg.content)
    }
  }
  return result
}
function bindings(page: Page, tree: ReturnType<typeof inspect>) {
  const wanted = slotIds(page)
  const layouts = tree.nodes.filter(({node}) => node.tag.endsWith('Layout') || node.tag.endsWith('-layout'))
  if (layouts.length !== 1) throw new Error(page.view + ': expected one layout for ' + page.id)
  const bound = boundSlots(layouts[0]!.node)
  const extra = bound.filter(id => !wanted.includes(id))
  const missing = wanted.filter(id => !bound.includes(id))
  const duplicate = bound.filter((id, i) => bound.indexOf(id) !== i)
  if (extra.length || missing.length || duplicate.length) {
    throw new Error(page.view + ': invalid slot binding; stale: ' + extra + '; missing: ' + missing + '; duplicate: ' + duplicate)
  }
}
function bindingContract(page: Page) {
  const layout = 'src/ui-gen/' + page.id + '.layout.vue'
  const relative = posix.relative(posix.dirname(page.view), layout)
  const expectedImport = relative.startsWith('.') ? relative : './'+relative
  const expectedSlots = slotIds(page)
  return {pageId:page.id, view:page.view, layout, expectedImport, expectedSlots}
}

// A compiler location is an offset into JS text, not a byte range or an
// instruction to rewrite a file. Never expose its source, message or stack.
function at(input: string, offset?: number) {
  if (offset === undefined || !Number.isSafeInteger(offset) || offset < 0 || offset > input.length) return {}
  const before = input.slice(0,offset)
  return {line:1+(before.match(/\n/g)?.length ?? 0), column:offset-before.lastIndexOf('\n')}
}

// Adoption must never mistake an existing, unrelated <Layout> for the
// generated layout. Recognize only a static default import used in the
// setup template; neither router config nor project scripts are evaluated.
export function adoptedBinding(page: Page, input: string, tree: Pick<ReturnType<typeof inspect>, 'nodes'>, nuxt: boolean) {
  const evidence = bindingContract(page)
  const {layout, expectedImport, expectedSlots} = evidence
  const {scriptSetup:setup,template} = parse(input, {filename:page.view}).descriptor
  const absent = {...evidence, importKind:null, reason:'import'}
  if (!setup || setup.src) return absent
  const script = ts.createSourceFile(page.view, setup.content, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  const imports = []
  const mismatches:number[] = []
  for (const item of script.statements) {
    if (!ts.isImportDeclaration(item) || !ts.isStringLiteral(item.moduleSpecifier)) continue
    const local = item.importClause?.name?.text
    const path = item.moduleSpecifier.text
    if (!local?.endsWith('Layout') || item.importClause?.isTypeOnly) continue
    // Compare literal specifiers. Never resolve an alias, read nuxt.config, or
    // use a path obtained from the application to access generated files.
    if (path === expectedImport) imports.push({local, importKind:'relative'})
    else if (nuxt && path === '~~/' + layout) imports.push({local, importKind:'nuxt-root'})
    else if (path.endsWith('.layout.vue')) mismatches.push(setup.loc.start.offset + item.moduleSpecifier.getStart(script))
  }
  if (!imports.length && mismatches.length === 1) return {...absent, issue:'wrong-import', ...at(input,mismatches[0])}
  if (imports.length !== 1) return absent
  const {local, importKind} = imports[0]!
  const used = tree.nodes.filter(({node}) => node.tag === local)
  if (used.length !== 1) return {...evidence, importKind, reason:'usage'}
  const target = used[0]!.node
  const slots = boundSlots(target)
  const templates = target.children.filter(node => node.type === NodeTypes.ELEMENT)
  const exact = slots.length === expectedSlots.length && expectedSlots.every(id => slots.includes(id))
    && templates.length === slots.length && templates.every(node => node.tag === 'template')
  if (!exact) return {...evidence, importKind, reason:'slots', issue:'slot-mismatch',
    ...at(input,template ? template.loc.start.offset+target.loc.start.offset : undefined)}
  return {...evidence, importKind, reason:'ok'}
}

// The native host supplies one bounded page and its source over stdin, never
// a path to load. This static observation is not a workspace check or receipt.
export type BindingInput = {
  page:Page; input:string; nuxt:boolean; output:string|null; record:string|null
}
type Issue = 'missing-end-tag'|'invalid-template'|'invalid-script'|'unsupported-block'|'dynamic-slot'|'analysis-incomplete'
function diagnose(input:string,sfc:SFCDescriptor,cause:unknown) {
  const issue = (reason:'syntax'|'unsupported', issue:Issue, offset?:number) => ({reason,issue,...at(input,offset)})
  const view = sfc.template
  if (cause instanceof DynamicSlotError && view) return issue('unsupported','dynamic-slot',view.loc.start.offset+cause.offset)
  // Recover only positions from the failing inline block. Never parse a
  // formatted exception string: it can contain paths and source excerpts.
  for (const block of [sfc.script,sfc.scriptSetup]) {
    if (!block || (block.lang && !['ts','js'].includes(block.lang))) continue
    try {
      babelParse(block.content,{sourceType:'module',plugins:block.lang==='ts'?['typescript']:[]})
    } catch (err) {
      if (err instanceof SyntaxError && 'pos' in err && typeof err.pos==='number' && err.pos>=0 && err.pos<=block.content.length) {
        return issue('syntax','invalid-script',block.loc.start.offset+err.pos)
      }
    }
  }
  if (view) {
    const first=compileTemplate({filename:sfc.filename,source:view.content,id:'ui-check',
      compilerOptions:{expressionPlugins:['typescript']}}).errors[0]
    if (typeof first==='object' && first.loc) return issue('syntax','invalid-template',view.loc.start.offset+first.loc.start.offset)
  }
  return issue('unsupported','analysis-incomplete')
}

export function bindingStatus({page,input,nuxt,output,record}:BindingInput) {
  const common = {scope:'page',runtimeVerified:false}
  const pending = {...common,...bindingContract(page),importKind:null,status:'pending'}
  const expected = digest(stamped(page.id+'.layout.vue',pageLayout(page)))
  if (output===null || record===null) return {...pending,reason:'layout-missing'}
  if (output!==expected || record!==expected) return {...pending,reason:'layout-mismatch'}
  const {descriptor:sfc,errors} = parse(input,{filename:page.view})
  const first = errors[0]
  if (first && 'code' in first && typeof first.code==='number') {
    return {...pending,reason:'syntax',issue:first.code===ErrorCodes.X_MISSING_END_TAG?'missing-end-tag':'invalid-template',
      ...at(input,first.loc?.start.offset)}
  }
  if (first || !sfc.template || sfc.template.src || (sfc.template.lang && sfc.template.lang!=='html') ||
    [sfc.script,sfc.scriptSetup].some(b=>b && (b.src || (b.lang && !['js','ts','jsx','tsx'].includes(b.lang))))) {
    return {...pending,reason:'unsupported',issue:'unsupported-block'}
  }
  try {
    const result = adoptedBinding(page,input,inspect(input,page.view),nuxt)
    return {...common,...result,status:result.reason==='ok'?'bound':'pending'}
  } catch (cause) {
    return {...pending,...diagnose(input,sfc,cause)}
  }
}
function readIcons(project: Project, node: ElementNode, names: Set<string>) {
  if (!['UiIcon', 'ui-icon'].includes(node.tag)) return
  const value = attr(node,'name')
  if (value?.type === NodeTypes.ATTRIBUTE && value.value) names.add(value.value.content)
  else if (binding(node,'name') && project.icons.candidates?.length) {
    project.icons.candidates.forEach(name => names.add(name))
  } else throw new Error('UiIcon needs a name or explicit candidate list')
}
function listVue(root: string, folder: string): string[] {
  const path = inside(root, folder)
  if (!existsSync(path)) return []
  return readdirSync(path,{withFileTypes:true}).flatMap(entry => {
    const child = folder + '/' + entry.name
    if (entry.isDirectory()) return sourceFolder(entry.name) ? listVue(root, child) : []
    return entry.isFile() && !entry.name.startsWith('.') && child.endsWith('.vue') ? [child] : []
  }).sort()
}
export function scan(root: string, project: Project, strict: boolean) {
  const names = new Set<string>()
  const pending: string[] = []
  const findings: Finding[] = []
  const props: Record<string,string[]> = {}
  const hashes = new Map<string,string>()
  const pages = new Map(project.pages.map(p => [p.view,p]))
  // Never recursively collect siblings of explicitly selected app/pages entries.
  let nuxt = false
  if (project.pages.some(page => !page.view.startsWith('src/'))) {
    const {path,raw,nuxt:isNuxt} = adoptionManifest(root)
    nuxt = isNuxt
    hashes.set(path,digest(raw))
  }
  const files = new Set([...pages.keys(), ...listVue(root,'src')])
  for (const file of files) {
    const path = inside(root, file)
    if (!existsSync(path) && !strict && file.startsWith('src/')) {
      pending.push(file)
      continue
    }
    if (!existsSync(path)) throw new Error('Missing view: ' + file)
    const input = readFileSync(path, 'utf8')
    hashes.set(path, digest(input))
    const tree = inspect(input, file)
    const page = pages.get(file)
    if (page && (page.bindingPending === true || !file.startsWith('src/'))) {
      if (adoptedBinding(page,input,tree,nuxt && !file.startsWith('src/')).reason !== 'ok') {
        if (strict) throw new Error(page.view + ': pending slot binding for ' + page.id)
        pending.push(file)
      }
    } else if (page) bindings(page, tree)
    tree.nodes.forEach(({node}) => readIcons(project,node,names))
    findings.push(...tree.findings)
    props[file] = tree.props
  }
  return {names, hashes, files:[...files], findings, props, pending}
}

export function repair(root: string, file: string, apply = false) {
  if (apply) rejectRetiredLock(root)
  if (!/^src\/(?:views|components)\//.test(file) || !vueView(file)) {
    throw new Error('Not a business component: ' + file)
  }
  const path = inside(root, file)
  const input = readFileSync(path, 'utf8')
  const {findings} = inspect(input, file)
  const text = fixes(input, findings)
  const diff = text === input ? [] : [{file, before: input, after: text}]
  if (!diff.length || !apply) return {diff, findings}
  inspect(text, file)
  const tmp = path + '.' + randomUUID() + '.tmp'
  exclusive(tmp, text)
  if (readFileSync(path, 'utf8') !== input) throw new Error('Changed during repair: ' + file)
  renameSync(tmp, path)
  return {diff, findings}
}
