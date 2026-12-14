import { build } from './index.js'
import type { Plugin } from 'vite'
import { resolve } from 'node:path'

export function uiManager(): Plugin {
  let root = ''
  return {
    name:'ui-manager-preview',
    apply:'serve',
    configResolved(config) {
      root = config.root
      build(root)
    },
    configureServer(server) {
      server.watcher.add(resolve(root, '.ui-manager.json'))
    },
    handleHotUpdate(context) {
      const file = resolve(context.file)
      if (file !== resolve(root,'.ui-manager.json')) return
      const {changed} = build(root)
      return changed.flatMap(item => [...context.server.moduleGraph.getModulesByFile(
        resolve(root,item).replaceAll('\\','/')) ?? []])
    },
  }
}
