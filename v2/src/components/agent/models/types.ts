import type { ModelEdit, SetupArea, SetupAreas } from '../../../shared/modelSetup'

export type Editor<A extends SetupArea> = {
  data: SetupAreas[A]
  review: (edit: Extract<ModelEdit, { area: A }>, summary: string, destructive?: boolean) => void
  protect: (kind?: 'setting edit') => void
}
export type Review = { edit: ModelEdit; summary: string; destructive?: boolean }
