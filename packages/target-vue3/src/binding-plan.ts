import { parse as parseDom, ElementTypes, NodeTypes, type TemplateChildNode } from '@vue/compiler-dom'
import { babelParse, compileScript, compileStyle, compileTemplate, parse } from '@vue/compiler-sfc'
import { transform } from 'lightningcss'
import { elements } from './ast.js'
import { digest, stamped } from './files.js'
import { pageLayout } from './layout.js'
import { vueView } from './model.js'
import { adoptedBinding, type BindingInput } from './scan.js'

type Reason = 'ok' | 'bound' | 'unsupported' | 'syntax' | 'conflict' | 'oversize' | 'layout-missing' | 'layout-mismatch'
type Edit = {startByte:number; text:string}
type Plan = {reason:Reason; edits:Edit[]}
const stop = (reason:Exclude<Reason,'ok'>):Plan => ({reason, edits:[]})
const limit = 256 * 1024
const alias = 'UiManagerLayout'
const tag = /^(?:main|section|article|aside|div|header|footer|nav|p|h[1-6]|ul|ol|figure)$/
const reserved = /ui[-_]?manager[-_]?layout|ui-gen[\\/]|\.layout\.vue/i
const unsafeContext = /\$(?:attrs|slots|parent|root|el|refs)\b|\b(?:defineOptions|defineSlots|defineExpose|defineModel|defineProps|defineEmits|useAttrs|useSlots|getCurrentInstance|inject|provide|resolveComponent|definePageMeta|useHead|useSeoMeta)\b/
const offline = {fileExists:() => false, readFile:() => undefined}

// Only the untouched adoption shape is eligible. Never synthesize bindings
// for user-defined slots, overlays, icons or alternate layout recipes.
function eligible({page,nuxt}: BindingInput) {
  if (!page || page.bindingPending !== true || typeof nuxt !== 'boolean'
    || typeof page.id !== 'string' || !/^[a-z][a-z0-9-]{0,127}$/.test(page.id)
    || page.id === 'app-shell' || !vueView(page.view) || page.view.length > 512
    || !Array.isArray(page.overlays) || page.overlays.length
    || !page.regions || Object.keys(page.regions).length !== 1) return false
  const rows = page.regions.main
  const row = rows?.[0]
  const block = row?.blocks?.[0]
  return Array.isArray(rows) && rows.length === 1 && row?.grid === '12'
    && Object.keys(row).length === 2 && Array.isArray(row.blocks) && row.blocks.length === 1
    && block?.id === 'content' && block.span === 12 && Object.keys(block).length === 2
}

function bounded(nodes:TemplateChildNode[], budget = {left:4096}, depth = 0):boolean {
  return depth <= 64 && nodes.every(node => --budget.left >= 0
    && (node.type !== NodeTypes.ELEMENT || bounded(node.children,budget,depth+1)))
}

// Importing the layout must not shadow an auto-import, macro, directive
// prologue or application component. Only accept local state we can explain.
function localState(ast:ReturnType<typeof babelParse>|null) {
  const locals = new Set<string>()
  const refs = new Set<string>()
  if (!ast) return locals
  if (ast.program.directives.length || ast.program.interpreter || ast.comments?.length) return null
  for (const item of ast.program.body) {
    if (item.type === 'ImportDeclaration') {
      if (item.source.value !== 'vue' || !item.specifiers.length || item.importKind === 'type'
        || item.attributes?.length || item.assertions?.length) return null
      for (const spec of item.specifiers) {
        if (spec.type !== 'ImportSpecifier' || spec.importKind === 'type'
          || spec.imported.type !== 'Identifier' || spec.local.name !== spec.imported.name
          || !['ref','shallowRef'].includes(spec.local.name)) return null
        refs.add(spec.local.name)
      }
      continue
    }
    if (item.type !== 'VariableDeclaration' || item.kind !== 'const') return null
    for (const decl of item.declarations) {
      if (decl.id.type !== 'Identifier' || !decl.init) return null
      const init = decl.init
      const literal = (t:string) => ['StringLiteral','NumericLiteral','BooleanLiteral','NullLiteral'].includes(t)
      if (!literal(init.type) && !(init.type === 'CallExpression' && init.callee.type === 'Identifier'
        && refs.has(init.callee.name) && init.arguments.length === 1 && literal(init.arguments[0]!.type))) return null
      locals.add(decl.id.name)
    }
  }
  return locals
}

function safeMarkup(nodes:TemplateChildNode[], locals:Set<string>): boolean {
  return nodes.every(node => {
    if (node.type === NodeTypes.TEXT) return true
    if (node.type === NodeTypes.INTERPOLATION) {
      return locals.has(node.content.loc.source.trim())
    }
    if (node.type !== NodeTypes.ELEMENT || node.tagType !== ElementTypes.ELEMENT
      || !/^[a-z][a-z0-9]*$/.test(node.tag)
      || /^(?:template|slot|component|script|style|html|body|head|iframe|object|svg|math)$/.test(node.tag)) return false
    return node.props.every(p => p.type === NodeTypes.ATTRIBUTE
      && !/^(?:ref|key|slot|is|on|style|v-|data-ui-|data-page|data-slot)/i.test(p.name)) && safeMarkup(node.children, locals)
  })
}

function simpleStyle(content:string, filename:string, scoped:boolean) {
  // The extra ancestors can change selectors. Leave contextual rules for review.
  if (/@|\/\*|\\|:slotted|:global|:deep|v-bind\(|--(?:ui-|desk\b|phone\b|tablet\b)|\.ui-(?:page|row|block)\b/i.test(content)) return false
  if (compileStyle({source:content, filename, scoped, id:'data-v-binding'}).errors.length) throw Error()
  let safe = true
  transform({filename, code:Buffer.from(content), visitor:{
    Declaration({property}) {
      if (/^(?:unparsed|custom|position|order|flex(?:-.+)?|grid-(?:area|column|row)(?:-start|-end)?|(?:place|align|justify)-self)$/.test(property)) safe = false
    },
    Selector(selector) {
      if (!selector.length || selector.some(p => p.type !== 'class' && p.type !== 'id')) safe = false
    },
  }})
  return safe
}

// Parse both the original and candidate through Vue. No application imports,
// preprocessors, user-supplied config, filesystem type lookup or evaluation.
function analyze({page,input,nuxt}:BindingInput) {
  const filename = page.view
  const {descriptor:sfc, errors} = parse(input,{filename,ignoreEmpty:false,sourceMap:false})
  if (errors.length) throw Error()
  const view = sfc.template
  const setup = sfc.scriptSetup
  if (!view || sfc.script || sfc.customBlocks.length || view.src || setup?.src
    || Object.keys(view.attrs).length || (setup && (setup.attrs.setup !== true
      || !['js','ts'].includes(setup.lang ?? 'js') || Object.keys(setup.attrs).some(k=>!['setup','lang'].includes(k))))
    || sfc.styles.some(s => Object.keys(s.attrs).some(k=>!['lang','scoped'].includes(k))
      || !['css'].includes(s.lang ?? 'css'))) return stop('unsupported')

  const blocks = parseDom(input, {parseMode:'sfc',comments:true}).children
  const outer = blocks.find(n => n.type === NodeTypes.ELEMENT && n.tag === 'template')
  // SFC attrs omit dynamic directives; v-pre is consumed by the DOM parser.
  if (outer?.type !== NodeTypes.ELEMENT || /\sv-pre(?=[\s=>/])/i.test(input)
    || blocks.some(n => n.type === NodeTypes.ELEMENT
      ? n.isSelfClosing || n.props.some(p=>p.type !== NodeTypes.ATTRIBUTE
        || (n.tag === 'script' ? !['lang','setup'].includes(p.name)
          : n.tag === 'style' ? !['lang','scoped'].includes(p.name) : true))
      : !(n.type === NodeTypes.TEXT && !n.content.trim()))) return stop('unsupported')
  const children = parseDom(view.content, {comments:true}).children
  const root = children[0]
  if (children.length !== 1 || root?.type !== NodeTypes.ELEMENT) return stop('unsupported')
  if (!bounded(children)) return stop('oversize')
  const ast = setup && babelParse(setup.content, {
    sourceType:'module', plugins:setup.lang === 'ts' ? ['typescript'] : [],
  })
  // Prevent type resolution in the project even on the read-only validation path.
  const script = setup && compileScript(sfc, {id:'binding',fs:offline,sourceMap:false})
  const compiled = compileTemplate({filename, source:view.content, id:'binding',
    compilerOptions:{bindingMetadata:script?.bindings,expressionPlugins:setup?.lang === 'ts' ? ['typescript'] : []}})
  if (compiled.errors.length) throw Error()
  const evidence = adoptedBinding(page,input,{nodes:elements(children)},nuxt && !filename.startsWith('src/'))
  if (evidence.reason === 'ok') return stop('bound')
  if (reserved.test(input) || evidence.importKind !== null || reserved.test(filename)
    || ast?.program.body.some(n=>n.type==='ImportDeclaration' && reserved.test(n.source.value))) return stop('conflict')
  const locals = localState(ast)
  if (!locals || !tag.test(root.tag) || !safeMarkup(children,locals) || unsafeContext.test(input)
    || setup?.content.includes('\\')
    || sfc.styles.some(s=>!simpleStyle(s.content, filename, s.scoped ?? false))) return stop('unsupported')
  return {root,offset:view.loc.start.offset,setupAt:setup?.loc.start.offset,
    templateAt:outer.loc.start.offset, path:evidence.expectedImport}
}

function plan(data:BindingInput):Plan {
  if (!data || typeof data.input !== 'string' || !eligible(data)) return stop('unsupported')
  const {page,input,output,record} = data
  const length = Buffer.byteLength(input)
  if (length > limit) return stop('oversize')
  if (input.includes('\0') || Buffer.from(input).toString() !== input) return stop('syntax')
  if (output == null || record == null) return stop('layout-missing')
  const expected = digest(stamped(page.id+'.layout.vue',pageLayout(page)))
  if (output !== expected || record !== expected) return stop('layout-mismatch')

  const parsed = analyze(data)
  if ('reason' in parsed) return parsed
  const {root,offset,setupAt,templateAt,path} = parsed
  const eol = input.includes('\r\n') ? '\r\n' : '\n'
  const statement = "import "+alias+" from '"+path+"';"
  const insert = (index:number,text:string):Edit => ({startByte:Buffer.byteLength(input.slice(0,index)),text})
  const edits = [
    setupAt === undefined ? insert(templateAt, '<script setup>'+eol+statement+eol+'</script>'+eol)
      : insert(setupAt, eol+statement+eol),
    insert(offset+root.loc.start.offset, '<UiManagerLayout><template #content>'),
    insert(offset+root.loc.end.offset, '</template></UiManagerLayout>'),
  ].sort((a,b)=>a.startByte-b.startByte)
  if (edits.some((edit,i) => i>0 && edit.startByte <= edits[i-1]!.startByte)) return stop('conflict')
  let result = Buffer.from(input)
  for (const {startByte,text} of [...edits].reverse()) {
    if (Buffer.byteLength(text)>512) return stop('oversize')
    result = Buffer.concat([result.subarray(0,startByte),Buffer.from(text),result.subarray(startByte)])
  }
  if (result.length > limit) return stop('oversize')
  const verify = analyze({...data,input:result.toString()})
  if (!('reason' in verify) || verify.reason !== 'bound') return stop('conflict')
  return {reason:'ok',edits}
}

export function bindingPlan(value:BindingInput|BindingInput[]) {
  const items = Array.isArray(value) ? value : [value]
  if (items.length < 1 || items.length > 100) throw Error('Expected 1–100 pages')
  const duplicates = (key:'id'|'view') => {
    const seen = new Set<string>()
    const conflicts = new Set<string>()
    for (const item of items) {
      const name = item?.page?.[key]
      if (typeof name !== 'string') continue
      if (seen.has(name.toLowerCase())) conflicts.add(name.toLowerCase())
      seen.add(name.toLowerCase())
    }
    return conflicts
  }
  const ids = duplicates('id'), views = duplicates('view')
  const results = items.map(item => {
    try {
      if (item?.page && (ids.has(item.page.id?.toLowerCase()) || views.has(item.page.view?.toLowerCase()))) return stop('conflict')
      return plan(item)
    } catch { return stop('syntax') } // Do not leak source excerpts or compiler diagnostics.
  })
  return Array.isArray(value) ? results : results[0]!
}
