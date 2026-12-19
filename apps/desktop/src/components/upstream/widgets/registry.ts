import type { Component } from 'vue'
import { byId, sources } from '../../references'
import { settings, type widgetConfig } from '../../../library/playground/settings'
import base from './index.css?raw'
import moments from '../../../../../../packages/design-knowledge/extensions/ui-moments/LICENSE.txt?raw'
import galaxy from '../../../../../../packages/design-knowledge/extensions/uiverse-galaxy/LICENSE.txt?raw'

export type Config = ReturnType<typeof widgetConfig>
const views = import.meta.glob<Component>('./*.vue', { eager:true, import:'default' })
const code = import.meta.glob<string>('./*.vue', { eager:true, query:'?raw', import:'default' })
const revisions = {
  'ui-moments':'a82d4693aa965034e676f0abf3bd4fcbdac8243c',
  'uiverse-galaxy':'adbd2adde0a299a3956ea288fb444ec01891ca41',
}
const order = [
  'actions-send','face-switch','strange-hound','afraid-yak','gestures-radial','actions-download',
  'brave-emu','actions-bell','gestures-step','white-parrot','actions-hint','interaction-release',
  'big-baboon','warm-falcon','actions-copy','ugly-dog','tame-sloth','mean-wolverine',
  'visible-focus','press-opacity','fluffy-fox','cold-ape',
] as const

export const widgets = order.map(key => {
  const sourceId = byId.has('ui-moments-'+key) ? 'ui-moments' : 'uiverse-galaxy'
  const entry = byId.get(sourceId+'-'+key)!
  const origin = sources.get(sourceId)!
  const file = './'+key+'.vue'
  const prefix = origin.url+'/blob/'+origin.ref+'/'
  if (origin.license!=='MIT' || origin.ref!==revisions[sourceId] || !entry.url.startsWith(prefix) || !views[file] || !code[file])
    throw new Error('Missing widget or attribution for '+key)
  const path = entry.url.slice(prefix.length).split('#')[0]!
  const original = sourceId==='ui-moments'
  const author = original ? origin.author : path.split('/')[1]!.split('_')[0]!
  const credit = [origin.name,author,origin.ref,path,entry.id].join(' · ')+'\n'+(original?moments:galaxy).trim()
  return { key, entry, origin, author, path, credit, view:views[file], source:code[file], base, motion:settings(entry,true) }
})

export const byWidgetId = new Map(widgets.map(widget => [widget.entry.id,widget]))
