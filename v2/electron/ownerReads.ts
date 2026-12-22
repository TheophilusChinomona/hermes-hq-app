import { ReadBudget } from './gatewaySourceBroker'

// One instance per operation. The resolver lives in main and returns only a
// saved, connected owner with that operation's grants. Never accept a client,
// credential, method or path from a renderer. No settled data is cached here.
export type ReadOwner<T> = {
  id: string
  incarnation: string
  permits(profile: string): boolean
  read(current: () => boolean): Promise<T>
}

const unavailable = 'This gateway changed. Refresh and try again.'

export class OwnerReads<T> {
  constructor(private resolve: (id: string) => ReadOwner<T> | undefined,
    private budget = new ReadBudget(), private operation = 'sidebar') {}

  async read(id: string, profiles: string[], allowed: () => boolean = () => true) {
    const owner = this.resolve(id)
    if (
      !owner ||
      owner.id !== id ||
      !allowed() ||
      !profiles.length ||
      !profiles.every((p) => owner.permits(p))
    )
      throw Error(unavailable)
    const current = () => {
      const next = this.resolve(id)
      return (
        allowed() &&
        next?.id === id &&
        next.incarnation === owner.incarnation &&
        profiles.every((p) => next.permits(p))
      )
    }
    const key = JSON.stringify([this.operation, id, owner.incarnation])
    const value = await this.budget.read(key, () => owner.read(current), current)
    // Every waiter rechecks its own profiles, including on a shared flight.
    if (!current()) throw Error(unavailable)
    return { value, current }
  }
}
