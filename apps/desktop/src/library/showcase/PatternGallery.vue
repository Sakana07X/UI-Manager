<script setup lang="ts">
import { selection as referenceItem, useCopy } from '../kit/useDesignKit'
import { computed, ref, watch } from 'vue'
import { UiBadge, UiButton, UiInput } from '@ui-manager/components'
import { lang, t } from '../../preferences'
import { sources, licenseLink } from '../../components/references'
import { patterns, patternSources, type Entry, type Selection } from './BuiltinCatalog'

defineProps<{ selection:Selection }>()
const source = ref('')
const query = ref('')
const { copy, copied, fallback:manual, reset } = useCopy()
watch([source, query, lang], reset, { flush:'sync' })

const transforms:Record<string,string> = {
  'big-baboon':'scale(1.12,.9)', 'brave-emu':'translateY(-4px) rotate(-3deg)',
  'afraid-yak':'translateY(-6px)', 'tame-sloth':'scale(1.05)',
  'mean-wolverine':'scaleX(1.12)', 'fluffy-fox':'scaleY(1.18)', 'cold-ape':'rotate(1turn)',
  'gestures-radial':'rotate(12deg)', 'interaction-release':'translateX(10px)',
}
const controls:Record<string,string> = {
  focus:'<ComboboxTrigger>Search</ComboboxTrigger><ComboboxInput :focus-on-open="false" aria-label="Search" />',
  virtual:'<ComboboxVirtualizer :options="filteredOptions" />',
  keyboard:'<ComboboxInput aria-label="Search" />',
  dialog:'<DialogTrigger>Open</DialogTrigger><DialogContent><DialogTitle>Settings</DialogTitle><DialogDescription>Preferences</DialogDescription></DialogContent>',
  popover:'<PopoverTrigger>Info</PopoverTrigger><PopoverContent>Details</PopoverContent>',
  tabs:'<TabsList aria-label="View"><TabsTrigger value="grid">Grid</TabsTrigger><TabsTrigger value="list">List</TabsTrigger></TabsList>',
  select:'<SelectTrigger aria-label="Size"><SelectValue placeholder="Size" /></SelectTrigger>',
  'dropdown-menu':'<DropdownMenuSubTrigger>Options</DropdownMenuSubTrigger>',
  tooltip:'<TooltipTrigger>Help</TooltipTrigger><TooltipContent>Press Esc to close</TooltipContent>',
  accordion:'<AccordionRoot type="single" collapsible orientation="vertical"><slot /></AccordionRoot>',
  switch:'<SwitchRoot aria-label="Notifications"><SwitchThumb /></SwitchRoot>',
  toast:'<ToastAction alt-text="Undo in history">Undo</ToastAction>',
  checkbox:'<CheckboxRoot :model-value="partial ? \'indeterminate\' : all" aria-label="Select all" />',
  'radio-group':'<RadioGroupRoot default-value="grid" aria-label="View"><RadioGroupItem value="grid">Grid</RadioGroupItem></RadioGroupRoot>',
  slider:'<SliderRoot :min="0" :max="100" :step="1"><SliderTrack /><SliderThumb aria-label="Opacity" /></SliderRoot>',
  progress:'<ProgressRoot :model-value="null" :max="100" aria-label="Loading" />',
  'alert-dialog':'<AlertDialogTitle>Reset?</AlertDialogTitle><AlertDialogDescription>Clears local changes.</AlertDialogDescription>',
  'toggle-group':'<ToggleGroupRoot type="single" default-value="grid"><ToggleGroupItem value="grid">Grid</ToggleGroupItem></ToggleGroupRoot>',
  'navigation-menu':'<NavigationMenuRoot orientation="horizontal"><NavigationMenuList><slot /></NavigationMenuList></NavigationMenuRoot>',
  menubar:'<MenubarContent><MenubarItem>Save</MenubarItem></MenubarContent>',
  'context-menu':'<ContextMenuContent><ContextMenuItem>Copy</ContextMenuItem></ContextMenuContent>',
  trigger:'<button type="button" :aria-pressed="active"><slot name="icon" :active="active" />Alerts</button>',
  variants:'<slot name="icon" :variant="variant" />',
  loading:'<component :is="selectedIcon" aria-hidden="true" />',
  stroke:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><slot /></svg>',
  title:'<svg role="img" viewBox="0 0 24 24"><title>{{ label }}</title><slot /></svg>',
}

function demo(key:string) {
  if (/switch|falcon|bell/.test(key)) return 'switch'
  if (key==='ugly-dog') return 'expand'
  if (/parrot|download|step|copy|send|hint/.test(key)) return 'toggle'
  if (/focus|yak|wolverine/.test(key)) return 'focus'
  if (/press|hound/.test(key)) return 'press'
  return 'lift'
}

function css(effect:string, transform:string) {
  if (effect==='switch') return `input[type="checkbox"] {
  appearance: none; width: 3em; padding: .2em; border: 1px solid; border-radius: 1em;
}
input[type="checkbox"]::before {
  content: ""; display: block; width: 1em; height: 1em; border-radius: 50%; background: currentColor;
}
input:checked { color: HighlightText; background: Highlight }
input:checked::before { margin-left: auto }
@media (prefers-reduced-motion: no-preference) {
  input[type="checkbox"]::before { transition: transform 400ms ease; margin-left: 0 }
  input[type="checkbox"]:checked::before { transform: translateX(1.4em) rotateY(180deg) }
}
@media (forced-colors:active) { input[type="checkbox"] { appearance: auto } }`
  if (effect==='expand') return `input + span::before { content: "+" }
input:checked + span::before { content: "−" }`
  if (effect==='toggle') return 'input[type="checkbox"] { accent-color: currentColor }\ninput:checked + span { font-weight: 700; text-decoration: underline }'
  const selector = { focus:':focus-visible', press:':active', lift:':is(:hover, :focus-visible)' }[effect]
  const state = effect==='press' ? 'opacity: .78' : 'outline: 2px solid currentColor; outline-offset: 3px'
  return `button${selector} { ${state} }
@media (prefers-reduced-motion: no-preference) {
  button { transition: transform 180ms ease-out, opacity 45ms cubic-bezier(.2,.8,.2,1) }
  button${selector} { transform: ${transform} }
}`
}

function card(entry:Entry) {
  const key = entry.id.slice(entry.sourceId.length+1)
  const effect = demo(key)
  const transform = transforms[key] ?? (effect==='lift'?'translateY(-4px)':'none')
  const snippet = controls[key] ?? css(effect, transform)
  const item = referenceItem(entry, snippet)
  const search = [entry.id, item.sourceName, ...entry.tags, ...Object.values(entry.title),
    ...Object.values(entry.recommendation)].join(' ').toLowerCase()
  return { entry, item, search, snippet, effect, transform, origin:sources.get(entry.sourceId), vue:!!controls[key] }
}
const cards = patterns.map(card)
const shown = computed(() => cards.filter(c => (!source.value || c.item.sourceId===source.value)
  && c.search.includes(query.value.trim().toLowerCase())))
</script>

<template>
  <section data-pattern-gallery>
    <header>
      <h2>{{ t('交互模式','Interaction patterns') }} <UiBadge tone="brand" role="status">{{ shown.length }}</UiBadge></h2>
      <UiInput type="search" v-model="query" :label="t('搜索交互模式','Search patterns')" hide-label
        :placeholder="t('搜索模式、来源或建议','Search patterns')" />
    </header>
    <nav :aria-label="t('模式来源','Pattern sources')">
      <button v-for="id in ['',...patternSources]" :key="id" type="button" :data-pattern-source="id"
        :aria-pressed="source===id" @click="source=id">
        {{ sources.get(id)?.name ?? t('全部','All') }} · {{ id ? cards.filter(c=>c.item.sourceId===id).length : cards.length }}
      </button>
    </nav>
    <p v-if="!shown.length">{{ t('没有匹配的模式，请更换关键词或来源。','No matches. Try a different search or source.') }}</p>
    <div class="patterns">
      <article v-for="{ entry,item,snippet,origin,vue,effect,transform } in shown" :key="entry.id" :data-pattern="entry.id">
        <small>{{ item.sourceName }} · {{ item.license }}</small>
        <h3>{{ entry.title[lang] }}</h3>
        <div v-if="!vue" class="demo">
          <label v-if="['toggle','switch','expand'].includes(effect)" :class="effect">
            <input type="checkbox" :aria-label="entry.title[lang]" />
            <span>{{ effect==='expand'?'＋':t('未选','Off') }}</span><span>{{ effect==='expand'?'−':t('已选','On') }}</span>
          </label>
          <button v-else type="button" :class="effect" :style="{ '--lift':transform }">
            {{ effect==='focus'?t('聚焦','Focus'):effect==='press'?t('按住','Hold'):t('悬停或聚焦','Hover or focus') }}
          </button>
        </div>
        <pre v-else tabindex="0">{{ snippet }}</pre>
        <p>{{ entry.recommendation[lang] }}</p>
        <details>
          <summary>{{ t('反例与原文','Pitfalls & source') }}</summary>
          <p>{{ entry.counterexample[lang] }}</p>
          <p>{{ origin?.author }} · {{ origin?.version }}</p>
          <code>{{ entry.url }}</code>
          <code v-if="origin">{{ licenseLink(origin) }}</code>
        </details>
        <footer>
          <UiButton variant="secondary" data-pattern-copy @click="copy(snippet,entry.id)">
            <span role="status">{{ copied===entry.id?t('已复制','Copied'):t('复制 ','Copy ')+(vue?'Vue':'CSS') }}</span>
          </UiButton>
          <UiButton variant="quiet" :aria-pressed="selection.has(item.id)" @click="selection.toggle(item)">{{ selection.label(item.id) }}</UiButton>
        </footer>
        <template v-if="manual===entry.id">
          <p role="status">{{ t('请手动复制代码。','Copy the code manually.') }}</p>
          <pre v-if="!vue" tabindex="0">{{ snippet }}</pre>
        </template>
      </article>
    </div>
  </section>
</template>

<style scoped>
section { border-top:1px solid var(--rule); padding-block:1rem; overflow-wrap:anywhere; line-height:1.55 }
header, nav, footer { display:flex; flex-wrap:wrap; align-items:center; gap:.45rem }
header, footer { justify-content:space-between }
h2 { font-size:1.1rem }
nav { margin:.65rem 0 1rem }
nav button,.demo button,.demo label { padding:.5rem .8rem; min-height:2.6rem; background:var(--ui-bg-surface); color:inherit;
  border:1px solid var(--rule); border-radius:2rem; font:inherit; cursor:pointer }
nav button:hover { background:var(--ui-bg-subtle) }
nav [aria-pressed=true] { color:var(--ui-brand); border-color:currentColor; background:var(--accent-wash); font-weight:600 }
.patterns { display:grid; gap:1rem; grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr)) }
article { display:flex; flex-direction:column; gap:.5rem; padding:1rem; min-width:0; border:1px solid var(--rule); border-radius:.85rem; background:var(--ui-bg-surface) }
h3 { font-size:1rem }
small,details p { color:var(--ui-text-secondary) }
summary { cursor:pointer; padding-block:.5rem; color:var(--ui-brand) }
footer { margin-top:auto; padding-top:.6rem; border-top:1px solid var(--rule) }
.demo,pre { min-height:7rem; padding:.85rem; margin:.25rem 0; background:var(--accent-wash); border-radius:.6rem }
.demo { display:grid; place-items:center }
.demo label { display:flex; align-items:center; gap:.6rem }
.demo input { accent-color:var(--ui-brand); cursor:pointer }
.demo input:focus-visible { outline:2px solid var(--ui-brand); outline-offset:3px }
.switch input { appearance:none; width:3.1rem; padding:.2rem; margin:0; border:1px solid currentColor; border-radius:2rem; color:var(--ui-text-secondary) }
.switch input::before { content:""; display:block; width:1.1rem; height:1.1rem; border-radius:50%; background:currentColor }
.switch input:checked { background:var(--ui-brand); color:var(--ui-text-inverse) }
.switch input:checked::before { margin-left:auto }
.expand span { font-size:1.25rem }
input:checked + span,input:not(:checked) ~ span:last-child { display:none }
input:checked ~ span:last-child { font-weight:700; text-decoration:underline }
button:focus-visible,.demo .focus:focus,.lift:hover { outline:2px solid var(--ui-brand); outline-offset:3px }
.press:active { opacity:.78 }
@media (prefers-reduced-motion:no-preference) {
  .switch input::before { transition:transform 400ms ease }
  .switch input:checked::before { margin-left:0; transform:translateX(1.4rem) rotateY(180deg) }
  .demo button { transition:transform 180ms ease-out,opacity 45ms cubic-bezier(.2,.8,.2,1) }
  .lift:is(:hover,:focus-visible),.focus:focus { transform:var(--lift) }
}
@media (forced-colors:active) { .switch input { appearance:auto } }
pre, code { display:block; white-space:pre-wrap; font:.8rem/1.55 var(--ui-mono,monospace); user-select:text }
</style>
