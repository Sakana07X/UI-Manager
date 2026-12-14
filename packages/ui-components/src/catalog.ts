import type { Component } from 'vue'
import * as controls from './index'

const standard: Readonly<Record<string, Component>> = Object.freeze({
  'ui-badge': controls.UiBadge,
  'ui-toolbar': controls.UiToolbar,
  'ui-disclosure': controls.UiDisclosure,
  'ui-split-pane': controls.UiSplitPane,
  'ui-button': controls.UiButton,
  'ui-button-group': controls.UiButtonGroup,
  'ui-tabs': controls.UiTabs,
  'ui-breadcrumbs': controls.UiBreadcrumbs,
  'ui-pagination': controls.UiPagination,
  'ui-dialog': controls.UiDialog,
  'ui-alert-dialog': controls.UiAlertDialog,
  'ui-drawer': controls.UiDrawer,
  'ui-toast': controls.UiToast,
  'ui-alert': controls.UiAlert,
  'ui-progress': controls.UiProgress,
  'ui-input': controls.UiInput,
  'ui-select': controls.UiSelect,
  'ui-textarea': controls.UiTextarea,
  'ui-checkbox': controls.UiCheckbox,
  'ui-radio-group': controls.UiRadioGroup,
  'ui-toggle': controls.UiToggle,
  'ui-table': controls.UiTable,
  'ui-card': controls.UiCard,
  'ui-accordion': controls.UiAccordion,
  'ui-tooltip': controls.UiTooltip,
  'ui-range': controls.UiRange,
})

/**
 * Explicitly bind trusted Vue imports. Configuration may select an ID but can never load code.
 * Consumers extending the catalog own the contract and styles of their local components.
 */
export function createComponentMap(overrides: Readonly<Record<string, Component>> = {}): Readonly<Record<string, Component>> {
  const map: Record<string, Component> = Object.assign(Object.create(null), standard)
  for (const [id, component] of Object.entries(overrides)) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(id) || !component ||
        !['object', 'function'].includes(typeof component)) {
      throw new TypeError('Expected component ID and an explicit Vue import: ' + id)
    }
    map[id] = component
  }
  return Object.freeze(map)
}
