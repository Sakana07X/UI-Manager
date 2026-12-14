import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc'
import { parse as template, NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import ts from 'typescript'
import { transform } from 'lightningcss'

type Rule = 'VUE001' | 'VUE002' | 'VUE003'
export type Finding = {
  rule: Rule
  severity: 'warning' | 'review'
  filename: string
  line: number
  column: number
  message: string
  insert?: number
}

export function attr(node: ElementNode, name: string) {
  return node.props.find(p => p.type === NodeTypes.ATTRIBUTE && p.name === name)
}
export function binding(node: ElementNode, name: string) {
  return node.props.find(p => p.type === NodeTypes.DIRECTIVE && p.name === 'bind'
    && p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.content === name)
}

export function elements(nodes: TemplateChildNode[], parent?: ElementNode) {
  const result: {node: ElementNode; parent?: ElementNode}[] = []
  for (const node of nodes) {
    if (node.type !== NodeTypes.ELEMENT) continue
    result.push({node, parent}, ...elements(node.children, node))
  }
  return result
}

function classes(node?: ElementNode) {
  const prop = node && attr(node, 'class')
  return prop?.type === NodeTypes.ATTRIBUTE ? prop.value?.content.split(/\s+/) ?? [] : []
}

type Report = (rule: Rule, index: number, message: string, insert?: number, review?: boolean) => void

function checkClasses(node: ElementNode, parent: ElementNode | undefined, report: Report) {
  const list = classes(node)
  const start = node.loc.start.offset
  const repeated = [node, parent].some(item => item?.props.some(p =>
    p.type === NodeTypes.DIRECTIVE && p.name === 'for'))
  if (list.includes('transition-all')) report('VUE002', start, 'Limit transition properties')
  if (repeated && list.some(c => c.startsWith('backdrop-blur'))) {
    report('VUE002', start, 'Avoid per-row blur on long lists', undefined, true)
  }
  if (!classes(parent).some(c => c === 'flex' || c === 'inline-flex')) return
  if (!list.some(c => c === 'truncate' || c.startsWith('line-clamp-'))) return
  if (list.includes('min-w-0')) return
  const prop = attr(node, 'class')
  if (prop?.type !== NodeTypes.ATTRIBUTE || !prop.value) return
  const value = prop.value.loc
  const safe = /^["']/.test(value.source) && !list.some(c => c.includes('min-w-'))
    && !binding(node, 'class') && !binding(node, 'style') && !attr(node, 'style')
  report('VUE003', start, 'Allow flex child to shrink', safe ? value.end.offset - 1 : undefined)
}

function checkEvents(node: ElementNode, report: Report, constants: Set<string>) {
  const index = node.loc.start.offset
  const directives = node.props.filter(p => p.type === NodeTypes.DIRECTIVE)
  const events = directives.filter(d => d.name === 'on').map(d => d.arg?.loc.source)
  if (events.some(e => e === 'mouseenter' || e === 'mouseover') &&
      !events.some(e => e === 'click' || e === 'focus' || e === 'pointerdown')) {
    report('VUE001', index, 'Provide keyboard and touch access')
  }
  for (const d of directives.filter(d => d.name === 'on' && d.exp)) {
    checkScript(d.exp!.loc.source, d.exp!.loc.start.offset, report, constants)
  }
  const loop = directives.find(p => p.name === 'for')?.exp?.loc.source
  if (!loop) return
  const [, alias, data] = loop.match(/^\s*\([^,]+,\s*(\w+)\s*\)\s+(?:of|in)\s+(.+)$/) ?? []
  const key = binding(node, 'key')
  if (!alias || !data || key?.type !== NodeTypes.DIRECTIVE || key.exp?.loc.source !== alias) return
  if (!constants.has(data) && !/^\[.*\]$|^\d+$/.test(data)) {
    report('VUE003', key.loc.start.offset, 'Use a stable business key')
  }
}

function checkScript(code: string, start: number, report: Report, constants: Set<string>) {
  const file = ts.createSourceFile('source.ts', code, ts.ScriptTarget.Latest, true)
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isArrayLiteralExpression(node.initializer)
      && (node.parent.flags & ts.NodeFlags.Const)) constants.add(node.name.getText())
    if (ts.isCallExpression(node)) {
      const call = node.expression.getText()
      const [source, callback] = node.arguments
      const position = start + node.getStart(file)
      if (/^(?:window\.)?(alert|confirm)$/.test(call)) {
        report('VUE001', position, 'Use an accessible dialog')
      }
      if (call === 'watch' && source && callback && /\bprops\./.test(source.getText())
        && /\.value\s*=(?!=)/.test(callback.getText())) {
        report('VUE002', position, 'Use computed state instead of mirroring props', undefined, true)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
}

function checkStyle(source: string, filename: string, offset: number, report: Report) {
  let hover = false
  let alternate = false
  transform({filename, code: Buffer.from(source), visitor: {
    Selector(selector) {
      for (const part of selector) {
        if (part.type !== 'pseudo-class') continue
        hover ||= part.kind === 'hover'
        alternate ||= ['focus', 'focus-visible', 'focus-within', 'active'].includes(part.kind)
      }
    },
  }})
  if (hover && !alternate) report('VUE001', offset, 'Verify hover actions are touch accessible', undefined, true)
}

export function inspect(source: string, filename: string) {
  const {descriptor, errors} = parse(source, {filename})
  const id = 'ui-check'
  if (errors.length) throw new Error(filename + ': ' + errors.join('\n'))
  const findings: Finding[] = []
  const constants = new Set<string>()
  const report: Report = (rule, index, message, insert, review) => {
    const before = source.slice(0, index)
    findings.push({rule, severity: review ? 'review' : 'warning', filename,
      line: before.split('\n').length, column: index - before.lastIndexOf('\n'), message, insert})
  }
  const script = descriptor.scriptSetup || descriptor.script ? compileScript(descriptor, {id}) : null
  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (block) checkScript(block.content, block.loc.start.offset, report, constants)
  }
  for (const block of descriptor.styles) {
    const result = compileStyle({filename, source: block.content, id, scoped:block.scoped})
    if (result.errors.length) throw new Error(filename + ': ' + result.errors.join('\n'))
    checkStyle(block.content, filename, block.loc.start.offset, report)
  }
  const view = descriptor.template
  const nodes = view ? elements(template(view.content).children) : []
  if (view) {
    const compiled = compileTemplate({source:view.content, filename, id, compilerOptions:{
      bindingMetadata: script?.bindings, expressionPlugins:['typescript'],
    }})
    if (compiled.errors.length) throw new Error(filename + ': ' + compiled.errors.join('\n'))
    const at: Report = (rule, index, msg, insert, review) => report(rule, view.loc.start.offset + index,
      msg, insert === undefined ? undefined : view.loc.start.offset + insert, review)
    for (const {node, parent} of nodes) {
      checkClasses(node, parent, at)
      checkEvents(node, at, constants)
    }
  }
  return {nodes, findings, props: Object.keys(script?.bindings ?? {}).filter(k => script?.bindings?.[k] === 'props')}
}

export function fixes(source: string, findings: Finding[]) {
  let text = source
  const edits = findings.flatMap(f => f.insert === undefined ? [] : [f.insert])
  for (const at of edits.sort((a,b) => b-a)) text = text.slice(0,at) + ' min-w-0' + text.slice(at)
  return text
}
