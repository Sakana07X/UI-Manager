// Consumer inputs for tests only. These are not user-selectable design records.
type State = Record<string, unknown>
export type Trigger = { id: string; props: State }
function fixture(
  name: string, group: string, selector: string, props: State,
  changes: Record<string, State>, events: string[] = [], text = ''
) {
  return {
    id: 'ui-' + name, group, selector, events, props, text,
    changes: Object.entries(changes).map(([id, props]) => ({ id, props }))
  }
}
const choices = [
  { value: 'open', label: 'Open', content: 'One' },
  { value: 'pending', label: 'Pending', content: 'Two' },
  { value: 'done', label: 'Done', content: 'Three' }
]
const disabled = choices.map((item, index) => ({ ...item, disabled: index === 1 }))
const columns = [{ key: 'id', label: 'ID', sortable: true }, { key: 'value', label: 'Value' }]
const long = 'X'.repeat(160)
const model = ['update:modelValue']
const overlay = ['update:open']
const messages = [{ id: 'a', message: 'First' }, { id: 'b', message: 'Second' }]

export const cases = [
  fixture('badge', 'feedback', 'span[data-tone]', { label: 'Ready' },
    { success: { tone: 'success' }, long: { label: long, tone: 'warning' } }),
  fixture('toolbar', 'action', '[role="toolbar"][aria-label]', { label: 'Actions' },
    { vertical: { orientation: 'vertical' }, horizontal: { orientation: 'horizontal' } }),
  fixture('disclosure', 'disclosure', 'button[aria-controls]', { label: 'Details', open: false },
    { open: { open: true }, long: { label: long } }, overlay, 'More information'),
  fixture('split-pane', 'data', '[role="separator"][aria-label]', { label: 'Workspace', modelValue: 35 },
    { minimum: { modelValue: -1, min: 25 }, maximum: { modelValue: 110, max: 75 } }, model),
  fixture('button', 'action', 'button', {}, { loading: { loading: true }, success: { success: true } }, ['click'], 'Submit'),
  fixture('button-group', 'action', '[role="radiogroup"][aria-label]', { label: 'State', options: choices, modelValue: 'open' },
    { disabled: { options: disabled }, selected: { modelValue: 'done' } }, model),
  fixture('tabs', 'navigation', '[role="tablist"][aria-label]', { label: 'Steps', items: choices, modelValue: 'open' },
    { disabled: { items: disabled }, last: { modelValue: 'done' } }, model),
  fixture('breadcrumbs', 'navigation', 'nav[aria-label]', { items: [{ label: 'Home', href: '#home' }, { label: 'Here' }] },
    { single: { items: [{ label: 'Here' }] }, long: { items: [{ label: long }] } }),
  fixture('pagination', 'navigation', 'nav[aria-label]', { pages: 4, modelValue: 1 },
    { last: { modelValue: 4 }, single: { pages: 1 } }, model),
  fixture('dialog', 'overlay', 'dialog[aria-labelledby]', { title: 'Dialog', open: false },
    { open: { open: true }, long: { title: long, open: true } }, overlay, 'Body'),
  fixture('alert-dialog', 'overlay', 'dialog[role="alertdialog"][aria-labelledby]', { title: 'Confirm', open: false },
    { open: { open: true }, detail: { description: 'Confirm action?', open: true } }, [...overlay, 'confirm', 'cancel']),
  fixture('drawer', 'overlay', 'dialog[aria-labelledby]', { title: 'Drawer', open: false },
    { open: { open: true }, long: { title: long, open: true } }, overlay, 'Body'),
  fixture('toast', 'feedback', 'ol[aria-label]', { items: [] },
    { stack: { items: messages }, single: { items: messages.slice(0, 1) } }, ['update:items', 'dismiss']),
  fixture('alert', 'feedback', '[role="status"]', { title: 'Notice', dismissible: true },
    { error: { tone: 'danger' }, fixed: { dismissible: false } }, ['dismiss']),
  fixture('progress', 'feedback', 'label progress', { label: 'Progress', value: 40 },
    { success: { value: 100 }, start: { value: 0 } }),
  fixture('input', 'field', 'label[for]', { label: '订单编号', modelValue: '' },
    { error: { error: '请输入完整编号。' }, hint: { hint: 'A101' } }, model),
  fixture('select', 'field', 'label[for]', { label: 'Status', options: choices, modelValue: 'open' },
    { disabled: { options: disabled }, error: { error: 'Choose one' } }, model),
  fixture('textarea', 'field', 'label[for]', { label: 'Notes', maxlength: 80, modelValue: '' },
    { full: { modelValue: 'x'.repeat(80) }, error: { error: 'Required' } }, model),
  fixture('checkbox', 'choice', 'label input[type="checkbox"]', { label: 'All', modelValue: false },
    { mixed: { indeterminate: true }, checked: { modelValue: true } }, model),
  fixture('radio-group', 'choice', 'fieldset legend', { label: 'Type', options: choices, modelValue: 'open' },
    { disabled: { options: disabled }, last: { modelValue: 'done' } }, model),
  fixture('toggle', 'choice', '[role="switch"]', { label: 'Enabled', modelValue: false },
    { disabled: { disabled: true }, checked: { modelValue: true } }, model),
  fixture('table', 'data', 'table caption', { caption: 'Records', columns, rows: [{ id: 'A102', value: 2 }, { id: 'A101', value: 1 }] },
    { long: { rows: [{ id: 'A103', value: long }] }, empty: { rows: [] }, loading: { loading: true } }, ['sort']),
  fixture('card', 'data', 'section header h2', { title: 'Item' },
    { long: { title: long }, short: { title: 'A' } }, [], 'Detail'),
  fixture('accordion', 'disclosure', 'button[aria-expanded]', { items: choices, modelValue: 'open' },
    { collapsed: { modelValue: '' }, disabled: { items: disabled } }, model),
  fixture('tooltip', 'disclosure', 'button[aria-label]', { label: 'More', text: 'Information' },
    { long: { text: long }, short: { text: 'Info' } }),
  fixture('range', 'choice', 'label[for]', { label: 'Level', modelValue: 50 },
    { minimum: { modelValue: 0 }, maximum: { modelValue: 100 } }, model)
]
