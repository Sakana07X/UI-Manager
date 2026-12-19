import type { Component } from 'vue'
import { byId } from '../references'
import demoLicense from '../../../../../packages/design-knowledge/extensions/reka-ui/LICENSE.txt?raw'

const views = import.meta.glob<Component>(['./*Preview.vue','../../library/pilots/*.vue'], { eager:true, import:'default' })
const snippets = import.meta.glob<string>(['./*Preview.vue','../../library/pilots/*.vue'], { eager:true, query:'?raw', import:'default' })
const revision = '0259b2b67eeb664887d52924a0160a57a5ecaa95'
const repository = 'https://github.com/unovue/reka-ui/blob/' + revision + '/'
export const source = {
  name:'Reka UI', dependency:'reka-ui@2.12.0', version:'2.12.0', peer:'Vue ≥ 3.5.22',
  author:'UnoVue Contributors', license:'MIT', revision,
  licenseUrl:repository + 'LICENSE', demoLicense:demoLicense.trim(),
}

export const groups = {
  overlays:{ zh:'浮层与反馈', en:'Overlays & feedback' },
  menus:{ zh:'导航与菜单', en:'Navigation & menus' },
  forms:{ zh:'表单与选择', en:'Forms & controls' },
  patterns:{ zh:'组合模式', en:'Composite patterns' },
}

function preview(name:string, zh:string, en:string, group:keyof typeof groups, keys:string, hintZh:string, hintEn:string) {
  const composite = group==='patterns'
  const file = composite ? '../../library/pilots/'+name+'.vue' : './'+name+'Preview.vue'
  const rules = keys ? keys.split(' ').map(key=>byId.get('reka-ui-'+key)!) : []
  const url = composite ? repository+'packages/core/src/Label/Label.vue' : repository+'docs/components/demo/'+name+'/css/index.vue'
  const title = { zh,en }
  const hint = { zh:hintZh, en:hintEn }
  const item = { id:'component:reka:'+name, kind:'component', title, summary:hint, url,
    sourceId:composite ? 'ui-manager' : 'reka-ui',
    sourceName:composite ? 'UI-Manager · '+source.dependency : source.dependency,
    license:composite ? 'Apache-2.0 + MIT' : source.license } as const
  const search = [name, zh, en, keys, ...rules.flatMap(rule=>Object.values(rule.title))].join(' ').toLowerCase()
  return { name, title, group, rules, hint, item, search, url, view:views[file]!, code:snippets[file]! }
}

export const previews = [
  preview('Dialog','对话框','Dialog','overlays','dialog',
    '打开编辑器，试试保存或取消。','Edit the profile, then save or cancel.'),
  preview('AlertDialog','确认对话框','Alert dialog','overlays','alert-dialog',
    '焦点先落在取消按钮上，Esc 可安全退出。','Focus starts on Cancel. Esc leaves the draft intact.'),
  preview('Popover','弹出面板','Popover','overlays','popover',
    '按 Enter 展开，Tab 切换控件，Esc 收起。','Enter opens the panel. Tab through controls and Esc to close.'),
  preview('Tooltip','工具提示','Tooltip','overlays','tooltip',
    '悬停或聚焦按钮查看快捷提示。','Hover or focus the button for a hint.'),
  preview('Toast','轻提示','Toast','overlays','toast',
    '保存后按 F8 聚焦通知，按 Esc 关闭。','Save, then press F8 to focus the notification and Esc to dismiss.'),
  preview('HoverCard','悬停卡片','Hover card','overlays','',
    '悬停、触摸或按 Tab 聚焦头像，按 Esc 关闭资料卡。','Hover, touch or Tab to the avatar. Esc dismisses the profile.'),
  preview('DropdownMenu','下拉菜单','Dropdown menu','menus','dropdown-menu menubar navigation-menu',
    '按 Enter 打开，选一个排列方式。','Press Enter to open and choose a sort order.'),
  preview('ContextMenu','上下文菜单','Context menu','menus','context-menu',
    '右击、长按或按 Shift + F10 打开菜单。','Right-click, long press or press Shift + F10 for actions.'),
  preview('Tabs','标签页','Tabs','menus','tabs',
    '切换视图时，对应的内容面板也会更新。','Switch tabs to reveal the associated panel.'),
  preview('Accordion','折叠面板','Accordion','menus','accordion',
    '按空格或 Enter 展开与收起。','Space or Enter toggles a section.'),
  preview('Combobox','可搜索选择框','Combobox','forms','keyboard focus virtual',
    '试着输入水果名筛选候选项。','Type a fruit name to filter the options.'),
  preview('Select','选择框','Select','forms','select',
    '用方向键选择导出格式。','Use arrow keys to choose an export format.'),
  preview('Switch','开关','Switch','forms','switch',
    '切换后立即更新通知状态。','Notification settings update immediately.'),
  preview('Checkbox','复选框','Checkbox','forms','checkbox',
    '空格切换单项，部分选中时总开关显示横线。','Space toggles one item. A dash means a partial selection.'),
  preview('RadioGroup','单选组','Radio group','forms','radio-group',
    '在互斥的保存频率中选择一项。','Choose one autosave interval.'),
  preview('Slider','滑块','Slider','forms','slider',
    '拖动滑块或按方向键微调透明度。','Drag or use the arrow keys to fine-tune opacity.'),
  preview('ToggleGroup','切换按钮组','Toggle group','forms','toggle-group',
    '按左右键移动焦点，试试不同的文字对齐方式。','Move focus with the arrow keys and try different text alignments.'),
  preview('Progress','进度条','Progress','forms','progress',
    '按 Enter 推进导出，完成后可重新开始。','Press Enter to advance the export or restart after completion.'),
  preview('ListDetail','主从列表详情','Master-detail list','patterns','',
    '用 ↑ ↓ 切换，窄屏按 Esc 返回所选行。','Use ↑ ↓ to change pages. Esc returns to the selected row on small screens.'),
  preview('SortableTable','可排序数据表','Sortable table','patterns','',
    '按 Tab 聚焦列头，Enter 或空格改变排序，读屏可获取方向。','Tab to a column header. Enter or Space sorts and exposes the direction to screen readers.'),
]

export function entryDetails(entry:typeof previews[number]) {
  const keyboard = entry.rules[0]?.url
  const credit = [source.dependency, source.author, source.license, revision].join(' · ')
  const pattern = entry.group==='patterns' ? 'UI-Manager · Apache-2.0\n' : ''
  const code = entry.code.trim() + '\n\n<!--\n' + pattern + [credit, entry.url, source.licenseUrl, source.demoLicense].join('\n') + '\n-->\n'
  return { url:entry.url, keyboard, code }
}
