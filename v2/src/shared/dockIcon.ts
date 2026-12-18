import choices from './dockIcons.json'
export { choices as dockIcons }
export type DockArt = keyof typeof choices
export type DockLook = 'automatic' | 'light' | 'dark'
export interface DockChoice {
  icon: DockArt
  look: DockLook
}
export interface DockStatus extends DockChoice {
  previews: Record<DockArt, string>
}
export type DockOps = { dockIcon: [{ action: 'status' } | ({ action: 'set' } & DockChoice), DockStatus] }
export function dockChoice(input: unknown): DockChoice {
  const { icon, look } = (input || {}) as DockChoice
  if (
    typeof icon !== 'string' ||
    !Object.hasOwn(choices, icon) ||
    !['automatic', 'light', 'dark'].includes(look)
  )
    throw Error('Choose an available Dock icon and appearance.')
  return { icon, look }
}
export const dockLook = (choice: DockChoice, dark: boolean) =>
  choice.look === 'automatic' ? (dark ? 'dark' : 'light') : choice.look
