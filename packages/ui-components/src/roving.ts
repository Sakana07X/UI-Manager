import type { Choice } from './types'

// A single tab stop. Skip disabled choices, wrap, and honor the host writing direction.
export function navigate(event: KeyboardEvent, items: Choice[], current: number, select: (index: number) => void) {
  const root = event.currentTarget as HTMLElement
  const enabled = items.flatMap((v, i) => v.disabled ? [] : [i])
  const count = enabled.length
  if (!count || event.altKey || event.ctrlKey || event.metaKey) return
  const forward = getComputedStyle(root).direction === 'rtl' ? -1 : 1
  const at = enabled.indexOf(current)
  let pos: number
  switch (event.key) {
    case 'Home': pos = 0; break
    case 'End': pos = count - 1; break
    case 'ArrowLeft': pos = at - forward; break
    case 'ArrowRight': pos = at + forward; break
    default: return
  }
  event.preventDefault()
  const next = enabled[(pos + count) % count]!
  select(next)
  root.querySelectorAll('button')[next]?.focus()
}

export function activeIndex(items: Choice[], value: string) {
  const index = items.findIndex(item => item.value === value && !item.disabled)
  return index >= 0 ? index : items.findIndex(item => !item.disabled)
}
