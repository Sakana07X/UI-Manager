import DialogPreview from './DialogPreview.vue'
import ComboboxPreview from './ComboboxPreview.vue'
import AccordionPreview from './AccordionPreview.vue'
import dialogCode from './DialogPreview.vue?raw'
import comboboxCode from './ComboboxPreview.vue?raw'
import accordionCode from './AccordionPreview.vue?raw'
import demoLicense from '../../../../../packages/design-knowledge/extensions/reka-ui/LICENSE.txt?raw'

const revision = '0259b2b67eeb664887d52924a0160a57a5ecaa95'
const repository = 'https://github.com/unovue/reka-ui/blob/' + revision + '/'

// Only explicitly reviewed, compiled components can be previewed. Never resolve a
// dynamic import or evaluate code from the knowledge catalog or user projects.
export const previews = [
  {
    name:'Dialog', title:{zh:'对话框', en:'Dialog'}, kind:{zh:'浮层', en:'Overlay'},
    view:DialogPreview, code:dialogCode,
    hint:{zh:'打开后按 Tab 在窗口内切换，按 Esc 返回触发按钮。', en:'Open the dialog. Tab stays inside; Esc returns focus to the trigger.'},
    lines:'374-L398',
  },
  {
    name:'Combobox', title:{zh:'可搜索选择框', en:'Combobox'}, kind:{zh:'表单', en:'Form'},
    view:ComboboxPreview, code:comboboxCode,
    hint:{zh:'输入文字筛选，用 ↑ ↓ 移动，按 Enter 选中或 Esc 取消。', en:'Type to filter. Move with ↑ ↓, select with Enter or cancel with Esc.'},
    lines:'724-L744',
  },
  {
    name:'Accordion', title:{zh:'折叠面板', en:'Accordion'}, kind:{zh:'内容展示', en:'Disclosure'},
    view:AccordionPreview, code:accordionCode,
    hint:{zh:'按 ↑ ↓ 切换标题，按空格键展开或收起。', en:'Use ↑ ↓ to move between headings. Press Space to toggle a section.'},
    lines:'356-L399',
  },
] as const

export const source = {
  name:'Reka UI', dependency:'reka-ui@2.12.0', version:'2.12.0', peer:'Vue ≥ 3.5.22',
  author:'UnoVue Contributors', license:'MIT', revision,
  licenseUrl:repository + 'LICENSE', demoLicense:demoLicense.trim(),
}

export function entryDetails(entry:typeof previews[number]) {
  const url = repository + 'docs/components/demo/' + entry.name + '/css/index.vue'
  const keyboard = repository + 'docs/content/docs/components/' + entry.name.toLowerCase() + '.md#L' + entry.lines
  const code = entry.code.trim() + '\n\n<!--\n' + url + '\n' + source.demoLicense + '\n-->\n'
  return { url, keyboard, code }
}
