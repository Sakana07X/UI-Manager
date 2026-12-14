import { computed, onMounted, onUnmounted, ref } from 'vue'

interface AppWindow {
  label:string
  minimize():Promise<void>
  toggleMaximize():Promise<void>
  close():Promise<void>
  isMaximized():Promise<boolean>
  isFocused():Promise<boolean>
  startDragging():Promise<void>
}
type Desktop = {__TAURI__?:{window?:{getCurrentWindow?:()=>AppWindow}}}
type Action = 'minimize'|'toggleMaximize'|'close'|'startDragging'

function current() {
  if (!/Windows/i.test(navigator.userAgent)) return
  try {
    const api = (window as Window & Desktop).__TAURI__?.window?.getCurrentWindow?.()
    if (api?.label==='main' && [api.minimize,api.toggleMaximize,api.close,api.startDragging,
      api.isMaximized,api.isFocused].every(fn=>typeof fn==='function')) return api
  } catch { /* A regular browser or isolated preview has no application window. */ }
}

export function useWindowControls() {
  const app = current()
  const maximized = ref(false)
  const focused = ref(true)
  const windowError = ref(false)
  const available = computed(()=>!!app)
  let request = 0
  let frame = 0
  async function refresh() {
    if (!app) return
    const revision=++request
    try {
      const [expanded,active]=await Promise.all([app.isMaximized(),app.isFocused()])
      if (request!==revision) return
      maximized.value=expanded
      focused.value=active
    } catch { if (request===revision) windowError.value=true }
  }
  function changed() {
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(refresh)
  }
  const events=['resize','focus','blur']
  onMounted(()=>{
    if (!app) return
    void refresh()
    for(const event of events) window.addEventListener(event,changed)
  })
  onUnmounted(()=>{
    request++
    cancelAnimationFrame(frame)
    for(const event of events) window.removeEventListener(event,changed)
  })
  async function control(action:Action) {
    if (!app) return
    windowError.value=false
    try {
      await app[action]()
      if (action==='toggleMaximize' || action==='startDragging') await refresh()
    } catch { windowError.value=true }
  }
  function drag(event:MouseEvent) {
    if (event.button!==0 || event.currentTarget!==event.target || !app) return
    if (event.detail===1) void control('startDragging')
    else if (event.detail===2) void control('toggleMaximize')
  }
  return {available,focused,maximized,windowError,control,drag}
}
