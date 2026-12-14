import { computed, ref, type Ref } from 'vue'
import { dark, expert } from '../preferences'
import { contrast, type DocumentState, type Draft } from './model'

export type Swatch = {mode:'light'|'dark';style:Record<string,string>;ratio:number}

export function useStudioTheme(project:Ref<DocumentState|undefined>,draft:Ref<Draft|undefined>) {
  const theme = ref<'host'|'light'|'dark'>('host')
  const canvasTheme = computed(() => theme.value==='host' ? (dark.value ? 'dark' : 'light') : theme.value)
  const seeds = ref('')
  const selected = computed(() => project.value?.library.palettes.find(x => x.id === draft.value?.palette))
  const seedKeys = ['brand','success','warning','info']
  const seedValues = computed(() => seeds.value.trim().split(/[ ,，]+/).filter(Boolean))
  const validSeeds = computed(() => seedValues.value.length<=4 && seedValues.value.every(color => /^#[a-f0-9]{6}$/i.test(color)))
  function modeColors(mode:'light'|'dark') {
    const values:Record<string,string> = {...selected.value?.modes[mode]}
    if (expert.value && validSeeds.value) seedValues.value.forEach((value,i) => {values[seedKeys[i]!] = value})
    return Object.fromEntries(Object.entries(values).filter(([key,color]) =>
      /^[a-z-]+$/.test(key) && /^#[a-f0-9]{6}$/i.test(color)).map(([key,value])=>['--ui-'+key,value]))
  }
  const colors = computed(() => modeColors(canvasTheme.value))
  const swatches = computed<Swatch[]>(() => {
    if (!expert.value || !selected.value || draft.value?.palette==='runtime-neutral') return []
    return (['light','dark'] as const).map(mode => {
      const style = modeColors(mode)
      return {mode,style,ratio:contrast(style['--ui-brand']!,style['--ui-bg-surface']!)}
    })
  })
  function download(tokens:string) {
    const overrides = seedValues.value.map((color,index) => '  --ui-'+seedKeys[index]+': '+color+';')
    const text = tokens + (overrides.length ? '\n:root, :root[data-theme="dark"] {\n'+overrides.join('\n')+'\n}\n' : '')
    const link = document.createElement('a')
    link.download = 'tokens.css'
    link.href = URL.createObjectURL(new Blob([text],{type:'text/css'}))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return {theme,canvasTheme,seeds,colors,validSeeds,swatches,download}
}
