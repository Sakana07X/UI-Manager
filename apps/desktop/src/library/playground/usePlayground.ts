import { computed, inject, onScopeDispose, ref, shallowRef } from 'vue'
import { context, project } from '../../host'
import type { Spec } from './settings'

export function usePlayground() {
  const spec = shallowRef<Spec>()
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  const reduced = ref(media.matches)
  const sync = () => { reduced.value = media.matches }
  media.addEventListener('change',sync)
  onScopeDispose(() => media.removeEventListener('change',sync))
  const disabled = computed(() => Boolean(project.value) &&
    context.value?.motion!=='subtle' && context.value?.motion!=='expressive')
  const blocked = computed(() => reduced.value || disabled.value)
  function open(next:Spec) { spec.value = next }
  function close() { spec.value = undefined }
  return { spec, open, close, disabled, blocked, reduced }
}

export function injectPlayground() {
  return inject<ReturnType<typeof usePlayground>>('live-playground')!
}
