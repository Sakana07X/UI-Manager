// Optional migration hints, not component aliases. Only import a Reka primitive
// after the application has explicitly selected and installed its dependency.
// Core does not import or redistribute reka-ui.
export const rekaMappings = {
  package: 'reka-ui',
  optional: true,
  source: 'https://reka-ui.com/',
  components: {
    UiDialog: { root: 'DialogRoot', parts: ['DialogTrigger', 'DialogContent', 'DialogTitle', 'DialogClose'], model: 'open' },
    UiAlertDialog: { root: 'AlertDialogRoot', parts: ['AlertDialogTitle', 'AlertDialogContent', 'AlertDialogAction', 'AlertDialogCancel'], model: 'open' },
    UiTabs: { root: 'TabsRoot', parts: ['TabsList', 'TabsTrigger', 'TabsContent'], model: 'modelValue' },
    UiSelect: { root: 'SelectRoot', parts: ['SelectTrigger', 'SelectValue', 'SelectContent', 'SelectItem'], model: 'modelValue' },
    UiTooltip: { root: 'TooltipRoot', parts: ['TooltipProvider', 'TooltipTrigger', 'TooltipContent'], model: 'open' },
    UiAccordion: { root: 'AccordionRoot', parts: ['AccordionItem', 'AccordionHeader', 'AccordionTrigger', 'AccordionContent'], model: 'modelValue' },
  },
} as const
