import { computed, inject, onScopeDispose, ref, shallowRef } from 'vue'
import { context } from '../../host'
import type { Spec } from './settings'

export function usePlayground() {
  const spec = shallowRef<Spec>()
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  const reduced = ref(media.matches)
  const sync = () => { reduced.value = media.matches }
  media.addEventListener('change',sync)
  onScopeDispose(() => media.removeEventListener('change',sync))
  const blocked = computed(() => reduced.value || context.value?.motion==='none')
  function open(next:Spec) { spec.value = next }
  function close() { spec.value = undefined }
  return { spec, open, close, blocked, reduced }
}

export function injectPlayground() {
  return inject<ReturnType<typeof usePlayground>>('live-playground')!
}
