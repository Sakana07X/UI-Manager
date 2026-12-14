import { inject, ref, type Ref, type InjectionKey } from 'vue'
export const studioLanguage:InjectionKey<Ref<'zh'|'en'>> = Symbol('studio-language')
export function useStudioLanguage() {
  const lang = inject(studioLanguage,ref<'zh'|'en'>('zh'))
  return {lang,t:(zh:string,en:string) => lang.value === 'zh' ? zh : en}
}
