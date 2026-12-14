import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { project, referenceVisit } from '../host'
import { byId, catalog, sources } from '../components/references'
import { lang } from '../preferences'

const topics = new Map(catalog.topics.map(item=>[item.id,item.title]))
export function topic(key:string){
  const value=topics.get(key)?.[lang.value]
  const duplicated=value && catalog.topics.some(item=>item.id!==key && item.title[lang.value]===value)
  return duplicated && key.startsWith('ux-')?'UX · '+value:value
}
const indexed = catalog.entries.map(entry => {
  const text = [entry.id, entry.sourceId, entry.sourceKey, entry.sourceCategory, sources.get(entry.sourceId)?.name,
    sources.get(entry.sourceId)?.author,...Object.values(entry.timing??{}),topics.get(entry.topicId)?.zh,topics.get(entry.topicId)?.en,
    ...entry.tags, ...[entry.sourceCategoryLabel,entry.title,entry.when,entry.recommendation,entry.counterexample,...(entry.sections??[])]
      .flatMap(field=>[field?.zh,field?.en])].join(' ').toLowerCase()
  return {entry,text}
})

function useFilters(visit: typeof referenceVisit.value) {
  // Seed filters before installing their reset watchers.
  const source = ref(visit?.source ?? '')
  const category = ref(visit?.category ?? '')
  const search = ref(visit?.search ?? '')
  const pool = computed(() => indexed.filter(({entry}) => !source.value || source.value === entry.sourceId))
  const categories = computed(() => {
    const names = new Map<string,string>()
    for (const {entry} of pool.value) {
      const key=source.value+':'+entry.topicId
      if (!names.has(key)) names.set(key, (topic(entry.topicId)??entry.sourceCategoryLabel[lang.value]))
    }
    return Array.from(names, ([id,label]) => ({id,label}))
  })
  const matches = computed(() => {
    const words=search.value.trim().toLowerCase().split(/\s+/)
    return pool.value.filter(({entry,text}) =>
      (!category.value || category.value===source.value+':'+entry.topicId) && words.every(word=>text.includes(word)))
  })
  return { source, category, search, categories, matches }
}

function useSelection(filters: ReturnType<typeof useFilters>, visit: typeof referenceVisit.value) {
  const { matches } = filters
  const chosen = ref(visit?.chosen ?? '')
  const limit = ref(visit?.limit ?? 30)
  const rows = computed(() => matches.value.slice(0,limit.value))
  const selectedHit=computed(()=>rows.value.find(({entry})=>entry.id===chosen.value)?.entry??rows.value[0]?.entry)
  const trail=ref<string[]>(visit?.trail.slice() ?? [])
  const active=computed(()=>byId.get(trail.value.at(-1)??'')??selectedHit.value)
  const previous=computed(()=>byId.get(trail.value.at(-2)??''))
  // Only a direct layout → linked scenario visit can supply a structure to compare.
  const fromLayout=computed(()=>{
    const layout=previous.value, scene=active.value
    if(layout?.kind==='layout' && layout.sections?.length && scene?.kind==='scenario' &&
      layout.appliesTo?.includes(scene.id))return layout
  })
  const origin = computed(() => active.value && sources.get(active.value.sourceId))
  const mobileDetail = ref(visit?.reading ?? false)
  const sequence=computed(()=>active.value?.sections?.map(item=>item[lang.value]))
  const related=computed(()=>{
    const item=active.value
    if(!item)return []
    return catalog.entries.filter(other=>item.appliesTo?.includes(other.id) || other.appliesTo?.includes(item.id))
  })
  return { chosen, limit, rows, trail, active, previous, fromLayout, origin, mobileDetail, sequence, related }
}

function useNavigation(state: ReturnType<typeof useSelection>) {
  const { trail, mobileDetail, limit, rows } = state
  const results = ref<HTMLElement>()
  const detail = ref<HTMLElement>()
  async function focusDetail(){
    mobileDetail.value=true
    await nextTick()
    const panel=detail.value
    if (panel) {
      panel.querySelector('details')?.removeAttribute('open')
      panel.focus({preventScroll:true})
      if (panel.querySelector('.back')?.getClientRects().length || panel.getBoundingClientRect().top<52 || panel.getBoundingClientRect().top>innerHeight/2)
        panel.scrollIntoView({block:'start'})
    }
  }
  async function back() {
    trail.value=[]
    mobileDetail.value=false
    await nextTick()
    results.value?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus()
  }
  async function more() {
    const first=rows.value.length
    limit.value+=30
    await nextTick()
    results.value?.querySelectorAll<HTMLButtonElement>('[data-design-entry]')[first]?.focus()
  }
  return { results, detail, focusDetail, back, more }
}

function useTrail(state: ReturnType<typeof useSelection>, nav: ReturnType<typeof useNavigation>) {
  const { trail, chosen, active, related } = state
  const { detail, focusDetail, back } = nav
  function follow(id:string){
    if(!active.value || !related.value.some(item=>item.id===id))return
    // A link is a new visit, even to the same scenario via another layout.
    // Keep adjacent visits together: trimming must not invent a previous layout.
    if(!trail.value.length)trail.value.push(active.value.id)
    trail.value.push(id)
    if(trail.value.length>catalog.entries.length)trail.value.shift()
    void focusDetail()
  }
  async function returnReference(){
    if(trail.value.length<2)return back()
    const id=trail.value.pop()
    await nextTick()
    const links=detail.value?.querySelectorAll<HTMLButtonElement>('[data-design-related]')
    const link=Array.from(links??[]).find(entry=>entry.dataset.designRelated===id)
    if(link)link.focus()
    else await focusDetail()
  }
  function select(id:string) {
    trail.value=[]
    chosen.value=id
    return focusDetail()
  }
  return { select, follow, returnReference }
}

export function useLibraryBrowser() {
  const owner = project.value?.id
  const visit = owner && referenceVisit.value?.projectId===owner ? referenceVisit.value : undefined
  const filters = useFilters(visit)
  const state = useSelection(filters, visit)
  const nav = useNavigation(state)
  const { source, category, search } = filters
  const { chosen, limit, trail, mobileDetail } = state
  const { results, detail } = nav
  onMounted(()=>{
    if(visit && results.value)results.value.scrollTop=visit.scrollTop
  })
  onBeforeUnmount(()=>{
    const current=project.value
    if(!owner || current?.id!==owner || !current.ready || current.readOnly)return
    referenceVisit.value={
      projectId:owner, source:source.value, category:category.value, search:search.value,
      chosen:chosen.value, limit:limit.value, trail:trail.value.slice(), reading:mobileDetail.value,
      scrollTop:results.value?.scrollTop ?? 0,
    }
  })
  watch(source,()=>{ category.value='' },{flush:'sync'})
  watch([source,category,search],()=>{
    trail.value=[]
    chosen.value=''
    mobileDetail.value=false
    limit.value=30
    if(results.value) results.value.scrollTop=0
    detail.value?.querySelector('details')?.removeAttribute('open')
  },{flush:'sync'})
  return { ...filters, ...state, ...nav, ...useTrail(state, nav) }
}

export type LibraryBrowser = ReturnType<typeof useLibraryBrowser>
