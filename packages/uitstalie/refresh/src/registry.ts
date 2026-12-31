/**
 * Registration and lookup of read-only refresh validation items.
 * @module @deepseek-ai/dsh-refresh/registry
 */

import { RefreshToolError } from './errors.ts'
import type { RefreshItemRegistration, RefreshService } from './types.ts'

/** In-memory item registry owned by one refresh plugin instance. */
export class RefreshItemRegistry implements RefreshService {
  private readonly items = new Map<string, RefreshItemRegistration>()
  private disposed = false

  /**
   * Register one validation item after validating its declaration.
   * @param item - item definition to register.
   * @returns disposer removing the item.
   */
  register(item: RefreshItemRegistration): () => void {
    if (this.disposed) {
      throw new RefreshToolError('refresh item registry has been disposed', 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.name !== 'string' || item.name.trim() === '') {
      throw new RefreshToolError('refresh item registration requires a non-empty name', 'REFRESH_REGISTRATION_INVALID')
    }
    if (this.items.has(item.name)) {
      throw new RefreshToolError(`refresh item "${item.name}" is already registered`, 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.owner !== 'string' || item.owner.trim() === '') {
      throw new RefreshToolError(`refresh item "${item.name}" requires a non-empty owner`, 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.description !== 'string' || item.description.trim() === '') {
      throw new RefreshToolError(`refresh item "${item.name}" requires a non-empty description`, 'REFRESH_REGISTRATION_INVALID')
    }
    if (typeof item.execute !== 'function') {
      throw new RefreshToolError(`refresh item "${item.name}" requires an execute function`, 'REFRESH_REGISTRATION_INVALID')
    }
    this.items.set(item.name, item)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      this.items.delete(item.name)
    }
  }

  /**
   * Get one registered item by name.
   * @param name - registered item name.
   * @returns the item registration, or undefined when not mounted.
   */
  get(name: string): RefreshItemRegistration | undefined {
    return this.items.get(name)
  }

  /**
   * List registered items in registration order.
   * @returns all mounted item registrations.
   */
  list(): RefreshItemRegistration[] {
    return [...this.items.values()]
  }

  /** Remove all registrations and refuse later registrations; called on unload. */
  dispose(): void {
    this.disposed = true
    this.items.clear()
  }
}
