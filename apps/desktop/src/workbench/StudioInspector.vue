<script setup lang="ts">
import { UiButton, UiCard } from '@ui-manager/components'
import { lang, expert, t } from '../preferences'
import type { DocumentState, Draft, Page } from './model'
import type { StudioTheme } from './useStudioTheme'

const props=defineProps<{project:DocumentState;draft:Draft;page:Page;busy:boolean;appearance:StudioTheme}>()
const emit=defineEmits<{save:[];exportTokens:[]}>()
const localName=defineModel<string>('name',{required:true})
const {theme,seeds,selected,validSeeds,modeColors,ratio}=props.appearance
</script>

<template>
  <UiCard class="studio-panel studio-properties">
    <h2>{{ t('主题工坊','Theme workshop') }}</h2>
    <label v-if="project.library.palettes.some(p=>p.id!=='runtime-neutral')">{{ t('配色','Palette') }}
      <select v-model="draft.palette"><option value="runtime-neutral">{{ t('无预设','No preset') }}</option><option v-for="p in project.library.palettes.filter(p=>p.id!=='runtime-neutral')" :key="p.id" :value="p.id">{{ p.title[lang] }}</option></select>
    </label>
    <label>{{ t('项目画布外观（仅预览）','Canvas appearance (preview only)') }}
      <select v-model="theme" data-canvas-mode>
        <option value="host">{{t('跟随工作台','Match workbench')}}</option>
        <option value="light">{{ t('浅色','Light') }}</option>
        <option value="dark">{{ t('深色','Dark') }}</option>
      </select>
    </label>
    <label>{{ t('字号','Type scale') }}<select v-model="draft.typography">
      <option>tool-compact</option><option>app-balanced</option><option>editorial-spacious</option>
    </select></label>
    <label>{{ t('密度','Density') }}<select v-model="draft.density">
      <option>compact</option><option>comfortable</option><option>spacious</option>
    </select></label>
    <label v-if="draft.transition!=='none'">{{ t('动效','Motion') }}<select v-model="draft.motion">
      <option>none</option><option>subtle</option><option>expressive</option>
    </select></label>
    <label>{{ t('主图标库','Icon library') }}
      <select v-model="draft.iconPack"><option v-for="icon in project.library.icons" :key="icon.id" :value="icon.id">{{ icon.id }}</option></select>
    </label>
    <label>{{ t('描边','Stroke') }} · {{ draft.stroke }}<input v-model.number="draft.stroke" type="range" min=".5" max="4" step=".25"></label>
    <details v-if="expert && selected && draft.palette!=='runtime-neutral'">
      <summary>{{ t('种子色与对比度','Seed colors and contrast') }}</summary>
      <label>{{ t('1–4 个十六进制色值，限预览与导出','1–4 hex colors, preview and export only') }}
        <input v-model.trim="seeds" :aria-invalid="!validSeeds" placeholder="#RRGGBB">
      </label>
      <p v-if="!validSeeds" role="alert">{{ t('用空格分隔六位色值。','Use space-separated six-digit hex colors.') }}</p>
      <p v-for="mode in (['light','dark'] as const)" :key="mode" :style="modeColors(mode)" class="studio-swatch">
        {{ mode }} · {{ page.title }} · {{ ratio(mode).toFixed(2) }}:1 · {{ ratio(mode)>=4.5 ? 'AA' : t('需调整','Adjust') }}
      </p>
    </details>
    <UiButton variant="secondary" v-if="expert" :disabled="busy || project.readOnly || !validSeeds" @click="emit('exportTokens')">{{ t('导出 tokens.css','Export tokens.css') }}</UiButton>
    <label>{{ t('本地预设名称','Local preset name') }}<input v-model.trim="localName" maxlength="48" placeholder="layout-v2"></label>
    <UiButton variant="secondary" :disabled="busy || project.readOnly" @click="emit('save')">{{ t('另存为配方','Save as recipe') }}</UiButton>
  </UiCard>
</template>
