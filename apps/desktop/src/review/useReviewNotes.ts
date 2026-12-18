import {computed, onBeforeUnmount, reactive, ref, watch} from 'vue'
import {choosing, context, contextFailed, noteDrafts, pageId, project, selectedPage, readContext, readStatus, writing} from '../host'
import {readNotes, addNote, type Note, type Validation} from '../views/ReviewTransport'

function useTargets(queue:Queue['queue']) {
  const rows = computed(() => {
    if (!project.value?.readOnly) return context.value?.rows.filter(row => row.length) ?? []
    return [...new Set(queue.items.flatMap(item => item.slot ? [item.slot] : []))].map(id => [id])
  })
  const overlays = computed(() => project.value?.readOnly ? [] : context.value?.overlays ?? [])
  const slots = computed(() => [...rows.value.flat(), ...overlays.value])
  const pageKey = computed(() => JSON.stringify([pageId.value, selectedPage.value?.view ?? selectedPage.value?.route]))
  const drafts = computed(() => noteDrafts.value.get(pageKey.value))
  const target = ref<string>()
  function restore() {
    if (project.value?.readOnly) { target.value = ''; return }
    if (!contextFailed.value && context.value?.page !== pageId.value) return
    const recent = Array.from(drafts.value?.keys() ?? []).reverse().find(key => !key || slots.value.includes(key))
    target.value = recent ?? slots.value[0] ?? ''
  }
  watch([slots, contextFailed], () => {
    if (target.value !== '' && !slots.value.includes(target.value ?? '')) restore()
  })
  const message = computed({
    get: () => target.value === undefined ? '' : drafts.value?.get(target.value) ?? '',
    set(text: string) {
      if (!project.value?.ready || project.value.readOnly || target.value === undefined) return
      // Insertion order remembers the last edited target. The empty key is the whole page.
      const next = new Map(drafts.value)
      next.delete(target.value)
      if (text) next.set(target.value, text)
      if (next.size) noteDrafts.value.set(pageKey.value, next)
      else noteDrafts.value.delete(pageKey.value)
    },
  })
  return reactive({rows, overlays, slots, pageKey, drafts, target, restore, message})
}

function useQueue() {
  const queue = reactive({
    items: [] as Note[], cursor: undefined as string | undefined, validation: undefined as Validation | undefined,
    expandedQueue: false, disconnected: false, busy: false, failure: false, cancelled: false, saved: false,
    session: 0,
  })
  async function pull(more = false, background = false) {
    const selected = pageId.value
    if (!selected || !project.value?.ready) return
    const request = ++queue.session
    if (!background) {
      queue.busy = true
      queue.failure = false
    }
    const revision = project.value.revision
    try {
      const result = await readNotes(selected, more ? queue.cursor : undefined)
      if (request !== queue.session || selected !== pageId.value || revision !== project.value?.revision) return
      queue.items = more ? [...queue.items, ...result.items] : result.items
      queue.cursor = result.cursor
      queue.validation = result.validation
      queue.expandedQueue = more
      queue.disconnected = false
    } catch {
      if (request !== queue.session) return
      queue.validation = undefined
      queue.disconnected = true
      if (!background) queue.failure = true
    } finally {
      if (request === queue.session && !background) queue.busy = false
    }
  }
  return {queue, pull}
}

type Queue = ReturnType<typeof useQueue>
type Targets = ReturnType<typeof useTargets>

function observe({queue, pull}: Queue, targets: Targets) {
  let refreshing = false
  const poll = window.setInterval(async () => {
    if (queue.busy || writing.value || choosing.value || refreshing || queue.expandedQueue || document.hidden) return
    refreshing = true
    try { await pull(false, true) } finally { refreshing = false }
  }, 6000)
  onBeforeUnmount(() => {
    queue.session++
    window.clearInterval(poll)
  })
  watch(() => project.value?.revision, () => {
    queue.validation = undefined
    queue.disconnected = true
  })
  watch(() => targets.pageKey, () => {
    targets.target = undefined
    Object.assign(queue, {validation: undefined, expandedQueue: false, disconnected: false,
      items: [], cursor: undefined, cancelled: false, saved: false})
    targets.restore()
    void pull()
  }, {immediate: true})
}

async function submit({queue, pull}: Queue, targets: Targets) {
  const {pageKey, message, target} = targets
  if (queue.busy || writing.value || !project.value?.ready || project.value.readOnly || !message.trim()) return
  if (target === undefined || (target && !targets.slots.includes(target))) return
  const pending = noteDrafts.value
  const request = ++queue.session
  queue.busy = writing.value = true
  queue.cancelled = queue.failure = queue.saved = false
  try {
    await addNote(pageId.value, target, message.trim())
    const notes = pending.get(pageKey)
    if (notes?.get(target) === message) notes.delete(target)
    if (notes?.size === 0) pending.delete(pageKey)
    if (request !== queue.session || pending !== noteDrafts.value || pageKey !== targets.pageKey) return
    queue.saved = true
    await Promise.all([pull(), readContext()])
  } catch (error) {
    if (request !== queue.session) return
    queue.cancelled = String(error).includes('cancelled')
    queue.failure = !queue.cancelled
  } finally {
    if (request === queue.session) queue.busy = false
    writing.value = false
  }
}

export function useReviewNotes() {
  const session = useQueue()
  const {queue, pull} = session
  const targets = useTargets(queue)
  observe(session, targets)
  function selectSlot(id: string) {
    if (!queue.busy && (!id || targets.slots.includes(id))) targets.target = id
  }
  async function refresh() {
    if (queue.busy) return
    queue.busy = true
    queue.saved = queue.cancelled = false
    const request = ++queue.session
    try {
      await readStatus()
      if (queue.session !== request) return
      await Promise.all([pull(), readContext()])
    } finally {
      if (queue.session === request) queue.busy = false
    }
  }
  const counts = computed(() => openCounts(queue.items))
  return reactive({targets, queue, counts, selectSlot, refresh, more: () => pull(true), add: () => submit(session, targets)})
}

export type ReviewNotes = ReturnType<typeof useReviewNotes>

export function openCounts(items:Note[]) {
  const counts=new Map<string,number>()
  for(const item of items) {
    const key=item.slot ?? ''
    if(item.status==='open')counts.set(key,(counts.get(key) ?? 0)+1)
  }
  return counts
}
