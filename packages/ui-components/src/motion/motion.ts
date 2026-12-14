export type MotionLevel = 'none' | 'subtle' | 'expressive'
export type SwitchStrategy = 'sequential' | 'grid-stack' | 'spatial'
export type MotionPreset = 'cross-fade' | 'fade-shift' | 'slide-x'

// An outgoing subtree must immediately stop accepting keyboard and pointer input.
// Pass the actual trigger when a panel may be closed from within its contents.
export function retire(element: Element, trigger?: HTMLElement | null) {
  if (element.contains(element.ownerDocument.activeElement) && trigger?.isConnected) {
    trigger.focus({ preventScroll: true })
  }
  element.setAttribute('inert', '')
}
