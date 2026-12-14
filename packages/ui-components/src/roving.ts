import type { Choice } from './types'

// A single tab stop. Skip disabled choices, wrap, and honor the host writing direction.
export function rovingIndex(event: KeyboardEvent, count: number, at: number, vertical = false) {
  const root = event.currentTarget as HTMLElement
  if (!count || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
  const forward = !vertical && getComputedStyle(root).direction === 'rtl' ? -1 : 1
  let pos: number
  switch (event.key) {
    case 'Home': pos = 0; break
    case 'End': pos = count - 1; break
    case vertical ? 'ArrowUp' : 'ArrowLeft': pos = at - forward; break
    case vertical ? 'ArrowDown' : 'ArrowRight': pos = at + forward; break
    default: return
  }
  event.preventDefault()
  return (pos + count) % count
}

export function navigate(event: KeyboardEvent, items: Choice[], current: number, select: (index: number) => void) {
  const root = event.currentTarget as HTMLElement
  const enabled = items.flatMap((v, i) => v.disabled ? [] : [i])
  const index = rovingIndex(event, enabled.length, enabled.indexOf(current))
  if (index === undefined) return
  const next = enabled[index]!
  select(next)
  root.querySelectorAll('button')[next]?.focus()
}

export function activeIndex(items: Choice[], value: string) {
  const index = items.findIndex(item => item.value === value && !item.disabled)
  return index >= 0 ? index : items.findIndex(item => !item.disabled)
}
