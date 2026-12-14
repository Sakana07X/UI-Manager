// These names describe paths in a virtual profile. No filesystem or client I/O.
/** @type {[string,string,string,string,string?][]} */
const profiles = [
  ['claude-code', 'Claude Code', '.mcp.json', 'CLAUDE.md', '.claude.json'],
  ['codex', 'Codex', '.codex/config.toml', 'AGENTS.md'],
  ['dsh', 'DSH', '.dsh/profiles/desktop/cordis.patch.yml', '.dsh/AGENTS.md'],
  ['cursor', 'Cursor', '.cursor/mcp.json', '.cursor/rules/ui-manager.mdc'],
  ['copilot', 'VS Code Copilot', '.vscode/mcp.json', '.github/instructions/ui-manager.instructions.md'],
  ['windsurf', 'Windsurf', '.codeium/windsurf/mcp_config.json', '.windsurf/rules/ui-manager.md'],
  ['cline', 'Cline', 'globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json', '.clinerules/ui-manager.md'],
  ['roo', 'Roo Code', '.roo/mcp.json', '.roo/rules/ui-manager.md', 'globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json'],
  ['antigravity', 'Antigravity', '.gemini/config/mcp_config.json', '.gemini/GEMINI.md', '.gemini/antigravity/mcp_config.json'],
  ['gemini', 'Gemini CLI', '.gemini/settings.json', 'GEMINI.md'],
  ['opencode', 'OpenCode', '.config/opencode/opencode.json', 'AGENTS.md'],
]
export const clients = profiles.map(([id, name, config, rules, alternate]) => ({
  id, name, rules, paths: alternate ? [config, alternate] : [config],
  group: id === 'cline' || id === 'roo' ? 'cline-roo' : id,
  format: config.split('.').at(-1),
}))

const plugin = '@deepseek-ai/dsh-mcp-client'
const start = '<!-- ui-manager:start -->'
const end = '<!-- ui-manager:end -->'
const binary = 'ui-manager-mcp'
function requireSafe(ok) {
  if (!ok) throw new Error('Manual merge required')
}
function getClient(id) {
  const client = clients.find(item => item.id === id)
  if (!client) throw new Error('Unknown client')
  return client
}
function field(id) {
  return id === 'opencode' ? 'mcp' : id === 'copilot' ? 'servers' : 'mcpServers'
}
function snippet(id) {
  if (id === 'codex') return '[mcp_servers.ui-manager]\ncommand = "' + binary + '"\nargs = []\n'
  if (id === 'dsh') return '    ui-manager:\n      command: ' + binary + '\n      args: []\n'
  const options = id === 'opencode' ? {type:'local', command:[binary], enabled:true}
    : {command:binary, args:[], ...(id === 'copilot' ? {type:'stdio'} : {})}
  return '"ui-manager": ' + JSON.stringify(options)
}
export function fixture(id, index = 0) {
  const {paths, rules} = getClient(id)
  requireSafe(paths[index])
  let config = '{\n  "' + field(id) + '": {\n    "notes": {"command":"notes"}\n  },\n  "theme": "system"\n}\n'
  if (id === 'codex') config = '# Keep this preference\nmodel = "local"\n[mcp_servers.notes]\ncommand = "notes"\n'
  if (id === 'dsh') config = '# Local plugins\nmodel: local\n"' + plugin + '":\n  mcpServers:\n    notes:\n      command: notes\nother-plugin: enabled\n'
  const preamble = id === 'cursor' || id === 'copilot' ? '---\n' + (id === 'cursor' ? 'globs' : 'applyTo') + ': "**/*.{vue,css,html}"\n---\n' : ''
  return {[paths[index]]: config, [rules]: preamble + '# Workspace rules\n'}
}

// Accept only the simple fixture dialect. Unsupported syntax must never be
// reserialized or normalized as a side effect of a preview.
function insert(id, source, fragment) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n'
  const patch = fragment.replaceAll('\n', nl)
  if (id === 'codex') {
    const seen = new Set()
    let table = ''
    for (const line of source.split(/\r?\n/)) {
      if (/^\s*(?:#.*)?$/.test(line)) continue
      const header = /^\[([\w.-]+)\]\s*(?:#.*)?$/.exec(line)
      const key = /^([\w-]+)\s*=\s*(?:"[^"\\]*"|true|false|\d+)\s*(?:#.*)?$/.exec(line)
      if (header) table = header[1]
      const name = header ? table : table + '.' + key?.[1]
      requireSafe((header || key) && !seen.has(name) && !table.startsWith('mcp_servers.ui-manager'))
      seen.add(name)
    }
    return {offset:source.length, patch:(source && !source.endsWith('\n') ? nl : '') + patch}
  }
  if (id === 'dsh') {
    const anchor = '"' + plugin + '":' + nl + '  mcpServers:' + nl
    requireSafe(source.split(plugin).length === 2 && source.includes(nl + anchor))
    requireSafe(!source.includes('ui-manager:') && source.split('  mcpServers:').length === 2)
    requireSafe(source.split(/\r?\n/).every(line => !line || line.startsWith('#') ||
      line === '"' + plugin + '":' || /^(?:  ){0,3}[\w-]+:(?: [\w.-]+)?$/.test(line)))
    return {offset:source.indexOf(anchor) + anchor.length, patch}
  }
  let obj
  try { obj = JSON.parse(source) } catch { requireSafe(false) }
  const key = field(id)
  const map = obj?.[key]
  requireSafe(map && typeof map === 'object' && !Array.isArray(map) && !Object.hasOwn(map, 'ui-manager'))
  const anchor = new RegExp('"' + key + '"\\s*:\\s*\\{', 'g')
  const matches = [...source.matchAll(anchor)]
  requireSafe(matches.length === 1 && !source.includes('\\u'))
  const offset = matches[0].index + matches[0][0].length
  const entry = nl + '    ' + patch + (Object.keys(map).length ? ',' : '')
  const next = JSON.parse(source.slice(0, offset) + entry + source.slice(offset))
  requireSafe(Object.hasOwn(next[key], 'ui-manager'))
  return {offset, patch:entry}
}
function removeOnce(input, patch) {
  requireSafe(input.split(patch).length === 2)
  return input.replace(patch, '')
}

export function createLab(id, initial = fixture(id)) {
  const {paths, rules} = getClient(id)
  const matches = paths.filter(path => Object.hasOwn(initial, path))
  requireSafe(matches.length === 1 && Object.hasOwn(initial, rules))
  const path = matches[0]
  let files = {...initial}
  let managed = null
  let initialBackup = null
  const rolling = []
  function plan(action) {
    requireSafe(['connect','refresh','disconnect'].includes(action))
    let config = files[path]
    let text = files[rules]
    if (managed) {
      config = removeOnce(config, managed.config)
      text = removeOnce(text, managed.rules)
      if (getClient(id).format === 'json') {
        try { requireSafe(!Object.hasOwn(JSON.parse(config)[field(id)], 'ui-manager')) }
        catch { requireSafe(false) }
      }
    }
    requireSafe(!text.includes(start) && !text.includes(end))
    if (action === 'disconnect') return {config, text, next:null}
    const entry = insert(id, config, snippet(id))
    const nl = text.includes('\r\n') ? '\r\n' : '\n'
    const block = [start, 'UI changes only: read page context, build layouts, then run checks via MCP.', end, ''].join(nl)
    const next = {config:entry.patch, rules:(text && !text.endsWith('\n') ? nl : '') + block}
    return {config:config.slice(0,entry.offset) + next.config + config.slice(entry.offset), text:text + next.rules, next}
  }
  function preview(action) {
    try {
      const {config, text, next} = plan(action)
      return {mode:'fixture', path, rules, changed:config !== files[path] || text !== files[rules],
        operation:action, fragment:(next ?? managed)?.config ?? '', ruleBlock:(next ?? managed)?.rules ?? ''}
    } catch {
      return {mode:'manual', operation:action, changed:false, fragment:snippet(id)}
    }
  }
  return {
    preview,
    apply(action) {
      const {config, text, next} = plan(action)
      if (config !== files[path] || text !== files[rules]) {
        initialBackup ??= {...files}
        rolling.unshift({...files})
        rolling.splice(5)
        files = {...files, [path]:config, [rules]:text}
      }
      managed = next
      return Boolean(managed)
    },
    // Model concurrent preference edits without touching any real profile.
    update(changes) {
      requireSafe(Object.keys(changes).every(k => [path,rules].includes(k) && typeof changes[k] === 'string'))
      files = {...files, ...changes}
    },
    snapshot: () => ({files:{...files}, connected:Boolean(managed),
      backups:{initial:initialBackup && {...initialBackup}, rolling:rolling.map(item => ({...item}))}}),
  }
}
