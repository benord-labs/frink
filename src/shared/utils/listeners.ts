/** Callbacks that hear about a change until they unsubscribe. */
export class Listeners extends Set<() => void> {
  /** Adds one and returns its unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.add(listener);
    return () => this.delete(listener);
  }
}
