import { inject, ref } from 'vue'
import { t } from '../../preferences'
import { catalog } from '../../components/references'
import type { DesignKitApi, KitItem } from '../kit/types'

export type Entry = typeof catalog.entries[number]
export function useSelection() {
  const kit = inject<DesignKitApi | null>('design-kit-api', null)
  const local = ref(new Set<string>())
  const has = (id:string) => kit?.has(id) ?? local.value.has(id)
  function toggle(item:KitItem) {
    if (kit) return kit.toggle(item)
    if (!local.value.delete(item.id)) local.value.add(item.id)
  }
  function label(id:string) {
    if (!has(id)) return t('加入选品','Add to kit')
    return kit ? t('已选','Selected') : t('已选（独立预览）','Selected (preview)')
  }
  return { has, toggle, label }
}
export type Selection = ReturnType<typeof useSelection>

export const groups = {
  actions:{ zh:'操作与徽章', en:'Actions & badges' },
  forms:{ zh:'表单与输入', en:'Forms & inputs' },
  layout:{ zh:'导航与布局', en:'Navigation & layout' },
  feedback:{ zh:'反馈与数据', en:'Feedback & data' },
}
const choices = "[{value:'a',label:'Light'},{value:'b',label:'Dark'}]"
const panels = "[{value:'a',label:'Grid',content:'12 columns'},{value:'b',label:'Gap',content:'16 px'}]"

function example(group:keyof typeof groups, name:string, zh:string, en:string, markup:string, initial?:string) {
  const setup = initial ? "import { ref } from 'vue'\nconst state = ref("+initial+")\n" : ''
  const snippet = `<script setup>
import { Ui${name} } from '@ui-manager/components'
import '@ui-manager/components/style.css'
${setup}</script>

<template>
  ${markup}
</template>`
  const item = { id:'component:'+name, kind:'component', sourceId:'ui-manager',
    sourceName:'@ui-manager/components', license:'Apache-2.0', title:{ zh:name, en:name }, summary:{ zh,en }, snippet } satisfies KitItem
  return { name, group, item, snippet }
}

export const builtins = [
  example('actions','Button','按钮 · 点击切换完成状态','Button · Toggle completion',
    '<UiButton :success="state" @click="state = !state">Save</UiButton>', 'false'),
  example('actions','ButtonGroup','按钮组 · 选择明暗模式','Button group · Pick a theme',
    `<UiButtonGroup label="Theme" v-model="state" :options="${choices}" />`, "'a'"),
  example('actions','Badge','徽章 · 标记发布状态','Badge · Show publication status',
    '<UiBadge tone="success">Published</UiBadge>'),
  example('actions','Toolbar','工具栏 · 用方向键切换操作','Toolbar · Move with arrow keys',
    '<UiToolbar label="Zoom"><button @click="state--">−</button>{{ state }}<button @click="state++">+</button></UiToolbar>', '100'),
  example('actions','Icon','图标 · 切换本地符号','Icon · Switch local symbols',
    '<svg width="0" height="0"><symbol id="demo:plus" viewBox="0 0 16 16"><path stroke="currentColor" d="M8 2v12M2 8h12"/></symbol></svg>\n  <UiIcon sprite="" name="demo:plus" label="Add" />'),
  example('forms','Input','输入框 · 命名项目','Input · Name a project',
    '<UiInput v-model="state" label="Project" />', "''"),
  example('forms','Textarea','多行文本 · 添加备注','Textarea · Leave a note',
    '<UiTextarea v-model="state" label="Notes" :maxlength="120" />', "''"),
  example('forms','Select','选择框 · 切换主题','Select · Choose a theme',
    `<UiSelect v-model="state" label="Theme" :options="${choices}" />`, "'a'"),
  example('forms','Checkbox','复选框 · 记住选择','Checkbox · Remember a choice',
    '<UiCheckbox v-model="state" label="Remember" />', 'false'),
  example('forms','RadioGroup','单选组 · 选择外观','Radio group · Choose appearance',
    `<UiRadioGroup v-model="state" label="Appearance" :options="${choices}" />`, "'a'"),
  example('forms','Toggle','开关 · 控制通知','Switch · Toggle notifications',
    '<UiToggle v-model="state" label="Notifications" />', 'true'),
  example('forms','Range','滑块 · 调整透明度','Range · Adjust opacity',
    '<UiRange v-model="state" label="Opacity (%)" />', '70'),
  example('layout','Card','卡片 · 组合标题与内容','Card · Group related content',
    '<UiCard title="Layout">12 columns</UiCard>'),
  example('layout','Tabs','标签页 · 切换面板','Tabs · Change panels',
    `<UiTabs v-model="state" label="Layout" :items="${panels}" />`, "'a'"),
  example('layout','Accordion','手风琴 · 展开一项','Accordion · Expand a section',
    `<UiAccordion v-model="state" :items="${panels}" />`, "'a'"),
  example('layout','Disclosure','折叠区 · 查看详情','Disclosure · Reveal details',
    '<UiDisclosure label="Layout">12 columns</UiDisclosure>'),
  example('layout','SplitPane','分栏 · 拖动或用方向键调整','Split pane · Drag or use arrows',
    '<UiSplitPane label="Width"><template #start>List</template><template #end>Details</template></UiSplitPane>'),
  example('layout','Breadcrumbs','面包屑 · 查看层级','Breadcrumbs · Show hierarchy',
    `<UiBreadcrumbs label="Path" :items="[{label:'Library'},{label:'Grid'}]" />`),
  example('layout','Pagination','分页 · 切换页码','Pagination · Change page',
    '<UiPagination v-model="state" :pages="8" />', '1'),
  example('feedback','Dialog','对话框 · 打开后按 Esc 关闭','Dialog · Press Esc to close',
    '<button @click="state = true">Open</button>\n  <UiDialog v-model:open="state" title="Layout">12 columns</UiDialog>', 'false'),
  example('feedback','AlertDialog','确认框 · 模拟确认或取消','Alert dialog · Confirm or cancel',
    '<button @click="state = true">Reset</button>\n  <UiAlertDialog v-model:open="state" title="Reset preview?" description="Preview only" />', 'false'),
  example('feedback','Drawer','抽屉 · 查看侧边信息','Drawer · Open a side panel',
    '<button @click="state = true">Open</button>\n  <UiDrawer v-model:open="state" title="Details">12 columns</UiDrawer>', 'false'),
  example('feedback','Toast','轻提示 · 显示并关闭通知','Toast · Show and dismiss a message',
    `<button @click="state = [{id:'1',message:'Saved'}]">Save</button>\n  <UiToast v-model:items="state" />`, '[]'),
  example('feedback','Alert','提示条 · 关闭或恢复提示','Alert · Dismiss a notice',
    '<UiAlert dismissible tone="success">Saved</UiAlert>'),
  example('feedback','Progress','进度条 · 逐步推进','Progress · Advance in steps',
    '<UiProgress label="Export" :value="state" /><button @click="state = (state + 20) % 120">Next</button>', '40'),
  example('feedback','Tooltip','工具提示 · 悬停或聚焦','Tooltip · Hover or focus',
    '<UiTooltip label="Help" text="Press Esc to close" />'),
  example('feedback','Table','表格 · 点击列头排序','Table · Sort by column',
    `<UiTable caption="Sizes" :columns="[{key:'px',label:'px',sortable:true}]" :rows="[{px:16},{px:8}]" />`),
]

export const patternSources = ['uiverse-galaxy','ui-moments','reka-ui','kubai-icons-vue']
export const patterns = patternSources.flatMap(id => catalog.entries.filter(entry => entry.sourceId === id))
