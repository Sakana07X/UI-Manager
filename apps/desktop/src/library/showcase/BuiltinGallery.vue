<script setup lang="ts">
import { useCopy } from '../kit/useDesignKit'
import { computed, ref, watch } from 'vue'
import {
  UiButton, UiButtonGroup, UiBadge, UiToolbar, UiInput, UiTextarea, UiSelect, UiCheckbox,
  UiRadioGroup, UiToggle, UiRange, UiCard, UiTabs, UiAccordion, UiDisclosure, UiSplitPane,
  UiBreadcrumbs, UiPagination, UiDialog, UiAlertDialog, UiDrawer, UiToast, UiAlert, UiProgress,
  UiTooltip, UiTable,
} from '@ui-manager/components'
import ToolIcon from '../../components/ToolIcon.vue'
import { lang, t } from '../../preferences'
import { builtins, groups, type Selection } from './BuiltinCatalog'

defineProps<{ selection:Selection }>()
const categories = Object.entries(groups).map(([id,label]) => ({ id, label }))
const group = ref('')
const query = ref('')
const { copy, copied, fallback:manual, reset } = useCopy()
watch([group, query, lang], reset, { flush:'sync' })
const shown = computed(() => builtins.filter(({ name, group:key, item }) =>
  (!group.value || key === group.value) &&
  [name, 'Ui'+name, item.summary.zh, item.summary.en].some(s => s.toLowerCase().includes(query.value.trim().toLowerCase()))))
const choices = computed(() => [{ value:'a', label:t('浅色','Light') }, { value:'b', label:t('深色','Dark') }])
const panels = computed(() => [
  { value:'a', label:t('网格','Grid'), content:t('12 列','12 columns') },
  { value:'b', label:t('间距','Gap'), content:'16 px' },
])
const saved = ref(false), published = ref(true), sun = ref(true), zoom = ref(100)
const theme = ref('a'), selected = ref('b'), radio = ref('a')
const title = ref('Studio'), notes = ref(''), checked = ref(false), notify = ref(true), opacity = ref(70)
const tab = ref('a'), accordion = ref('a'), page = ref(1), split = ref(40)
const dialog = ref(false), confirm = ref(false), drawer = ref(false), dismissed = ref(false)
const toasts = ref<{id:string; message:string}[]>([])
const progress = ref(40)
const rows = [{ size:'M', px:16 }, { size:'S', px:8 }]
const close = computed(() => t('关闭','Close'))
const preview = computed(() => t('仅供预览，不会修改项目。','Preview only. No project changes.'))
</script>

<template>
  <section data-builtin-gallery>
    <header>
      <h2>@ui-manager/components <UiBadge tone="brand" role="status">{{ shown.length }}</UiBadge></h2>
      <UiInput type="search" v-model="query" :label="t('搜索内置组件','Search built-ins')" hide-label
        :placeholder="t('搜索组件或用途','Search built-ins')" />
    </header>
    <nav :aria-label="t('组件分类','Component category')">
      <UiButton :variant="group ? 'quiet' : 'primary'" :aria-pressed="!group" @click="group=''">{{ t('全部','All') }}</UiButton>
      <UiButton v-for="category in categories" :key="category.id" :data-builtin-group="category.id" :variant="group===category.id?'primary':'quiet'"
        :aria-pressed="group===category.id" @click="group=category.id">{{ category.label[lang] }}</UiButton>
    </nav>
    <p v-if="!shown.length">{{ t('没有匹配的组件，请更换关键词或分类。','No matches. Try a different search or category.') }}</p>
    <div class="gallery">
      <article v-for="{ name, item, snippet } in shown" :key="name" :data-builtin="name">
        <h3>{{ name }}</h3>
        <p>{{ item.summary[lang] }}</p>
        <div class="sample">
          <UiButton v-if="name==='Button'" :success="saved" :success-label="t('已保存','Saved')" @click="saved=!saved">
            {{ saved?t('已保存','Saved'):t('保存','Save') }}
          </UiButton>
          <UiButtonGroup v-else-if="name==='ButtonGroup'" v-model="theme" :options="choices" :label="t('主题','Theme')" />
          <UiButton v-else-if="name==='Badge'" variant="secondary" @click="published=!published">
            <UiBadge :tone="published?'success':'neutral'">{{ published?t('已发布','Published'):t('草稿','Draft') }}</UiBadge>
          </UiButton>
          <UiToolbar v-else-if="name==='Toolbar'" :label="t('缩放','Zoom')">
            <UiButton variant="secondary" :disabled="zoom<=10" :aria-label="t('缩小','Zoom out')" @click="zoom-=10">−</UiButton>
            <output>{{ zoom }}%</output>
            <UiButton variant="secondary" :aria-label="t('放大','Zoom in')" @click="zoom+=10">+</UiButton>
          </UiToolbar>
          <UiButton v-else-if="name==='Icon'" variant="secondary" :aria-label="t('切换图标','Change icon')" @click="sun=!sun">
            <ToolIcon :name="sun?'sun':'moon'" size="1.5rem" />
          </UiButton>
          <UiInput v-else-if="name==='Input'" v-model="title" :label="t('项目名称','Project name')" />
          <UiTextarea v-else-if="name==='Textarea'" v-model="notes" :maxlength="120" :label="t('备注','Notes')" />
          <UiSelect v-else-if="name==='Select'" v-model="selected" :options="choices" :label="t('主题','Theme')" />
          <UiCheckbox v-else-if="name==='Checkbox'" v-model="checked" :label="t('记住选择','Remember')" />
          <UiRadioGroup v-else-if="name==='RadioGroup'" v-model="radio" :options="choices" :label="t('外观','Appearance')" />
          <UiToggle v-else-if="name==='Toggle'" v-model="notify" :label="t('允许通知','Notifications')" />
          <UiRange v-else-if="name==='Range'" v-model="opacity" :label="t('透明度','Opacity')+' (%)'" />
          <UiCard v-else-if="name==='Card'" :title="t('布局','Layout')">
            <UiDisclosure :label="t('规格','Specs')">{{ panels[0]?.content }}</UiDisclosure>
          </UiCard>
          <UiTabs v-else-if="name==='Tabs'" v-model="tab" :items="panels" :label="t('布局','Layout')" />
          <UiAccordion v-else-if="name==='Accordion'" v-model="accordion" :items="panels" />
          <UiDisclosure v-else-if="name==='Disclosure'" :label="t('布局详情','Layout details')">{{ panels[0]?.content }}</UiDisclosure>
          <UiSplitPane v-else-if="name==='SplitPane'" v-model="split" :label="t('分栏宽度','Pane width')">
            <template #start>{{ split }}%</template><template #end>{{ 100-split }}%</template>
          </UiSplitPane>
          <UiBreadcrumbs v-else-if="name==='Breadcrumbs'" :label="t('路径','Path')" @click.prevent="page=1"
            :items="[{label:t('画廊','Gallery'),href:'#'}, {label:t('第 ','Page ')+page}]" />
          <UiPagination v-else-if="name==='Pagination'" v-model="page" :pages="8" :label="t('分页','Pagination')"
            :first-label="t('首页','First')" :last-label="t('末页','Last')" :next-label="t('下一页','Next')" :previous-label="t('上一页','Previous')" />
          <template v-else-if="name==='Dialog'">
            <UiButton @click="dialog=true">{{ t('打开对话框','Open dialog') }}</UiButton>
            <UiDialog v-model:open="dialog" :title="t('布局','Layout')" :close-label="close">{{ preview }}</UiDialog>
          </template>
          <template v-else-if="name==='AlertDialog'">
            <UiButton variant="danger" @click="confirm=true">{{ t('重置进度','Reset progress') }}</UiButton>
            <UiAlertDialog v-model:open="confirm" :title="t('重置示例进度？','Reset sample progress?')" :description="preview"
              :cancel-label="t('取消','Cancel')" :confirm-label="t('重置','Reset')" @confirm="progress=0" />
          </template>
          <template v-else-if="name==='Drawer'">
            <UiButton @click="drawer=true">{{ t('打开抽屉','Open drawer') }}</UiButton>
            <UiDrawer v-model:open="drawer" :title="t('详情','Details')" :close-label="close">{{ preview }}</UiDrawer>
          </template>
          <template v-else-if="name==='Toast'">
            <UiButton @click="toasts=[{ id:'preview',message:preview }]">{{ t('显示通知','Show toast') }}</UiButton>
            <UiToast v-model:items="toasts" :label="t('通知','Notifications')" :dismiss-prefix="close+' '" />
          </template>
          <template v-else-if="name==='Alert'">
            <UiButton v-if="dismissed" @click="dismissed=false">{{ t('恢复提示','Restore alert') }}</UiButton>
            <UiAlert v-else tone="success" dismissible :close-label="close" @dismiss="dismissed=true">{{ preview }}</UiAlert>
          </template>
          <template v-else-if="name==='Progress'">
            <UiProgress :label="t('导出','Export')" :value="progress" />
            <UiButton variant="secondary" @click="progress=(progress+20)%120">{{ progress===100?t('重置','Reset'):'+20%' }}</UiButton>
          </template>
          <UiTooltip v-else-if="name==='Tooltip'" :label="t('帮助','Help')" :text="t('按 Esc 关闭','Press Esc to close')" />
          <UiTable v-else-if="name==='Table'" :caption="t('尺寸','Sizes')" :rows="rows" row-key="size"
            :columns="[{key:'size',label:t('规格','Size')},{key:'px',label:'px',sortable:true}]" />
        </div>
        <footer>
          <UiButton variant="secondary" data-copy-vue @click="copy(snippet,name)">
            <span role="status">{{ copied===name?t('已复制','Copied'):t('复制 Vue 3 代码','Copy Vue 3') }}</span>
          </UiButton>
          <UiButton variant="quiet" :aria-pressed="selection.has(item.id)" @click="selection.toggle(item)">{{ selection.label(item.id) }}</UiButton>
        </footer>
        <template v-if="manual===name">
          <p role="status">{{ t('请手动复制下方代码。','Copy the code below manually.') }}</p>
          <pre tabindex="0">{{ snippet }}</pre>
        </template>
      </article>
    </div>
  </section>
</template>

<style scoped>
section { border-top:1px solid var(--rule); padding-block:1rem; overflow-wrap:anywhere }
header, nav, footer { display:flex; flex-wrap:wrap; align-items:center; gap:.35rem }
header { justify-content:space-between }
h2 { font-size:1.1rem }
nav { margin:.65rem 0 1rem }
.gallery { display:grid; gap:1rem; grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr)) }
article { display:flex; flex-direction:column; gap:.5rem; padding:1rem; min-width:0; border:1px solid var(--rule); border-radius:.85rem; background:var(--ui-bg-surface) }
h3 { font:600 1rem var(--ui-mono,monospace) }
p { color:var(--ui-text-secondary); line-height:1.5 }
.sample { flex:1; display:grid; align-content:center; justify-items:center; gap:.55rem; min-height:8rem;
  grid-template-columns:minmax(0,1fr); padding:1rem .5rem; margin-block:.4rem; background:var(--accent-wash); border-radius:.6rem }
.sample > :is(div,fieldset,section) { justify-self:stretch }
footer { justify-content:space-between }
pre { white-space:pre-wrap; font-size:.8rem; user-select:text }
</style>
