import { bound } from '../host'
export type Operation = 'studio read'|'studio preview'|'studio apply'|'studio undo'|'studio save'|'studio synthesize'
export type StudioBridge = (op:Operation, payload:Record<string,unknown>) => Promise<unknown>

export const studio:StudioBridge = (op,payload) => bound('studio',{op,payload})
