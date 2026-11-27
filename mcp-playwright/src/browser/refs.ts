export type RefDescriptor =
  | { kind: 'element'; marker: string; role: string; name: string; tag: string; type: string }
  | { kind: 'frame'; marker: string; name: string };

type Stored = { tabId: string; generation: number; descriptor: RefDescriptor };
export class RefRegistry {
  private generations = new Map<string, number>();
  private entries = new Map<string, Stored>();
  private sequence = 0;
  beginSnapshot(tabId: string): number {
    const generation = (this.generations.get(tabId) ?? 0) + 1;
    this.generations.set(tabId, generation);
    for (const [ref, value] of this.entries) if (value.tabId === tabId) this.entries.delete(ref);
    return generation;
  }
  invalidate(tabId: string): void { this.beginSnapshot(tabId); }
  currentGeneration(tabId: string): number { return this.generations.get(tabId) ?? 0; }
  add(tabId: string, descriptor: RefDescriptor): string {
    if (!['element','frame'].includes(descriptor.kind) || !descriptor.marker) throw new Error('INVALID_REF_DESCRIPTOR');
    const generation = this.generations.get(tabId);
    if (!generation) throw new Error('SNAPSHOT_REQUIRED');
    const ref = `r${generation}-${++this.sequence}`;
    this.entries.set(ref, { tabId, generation, descriptor });
    return ref;
  }
  get(tabId: string, ref: string): RefDescriptor {
    const stored = this.entries.get(ref);
    if (!stored || stored.tabId !== tabId || stored.generation !== this.generations.get(tabId)) throw new Error('STALE_REF');
    return stored.descriptor;
  }
  clearTab(tabId: string): void {
    this.generations.delete(tabId);
    for (const [ref, value] of this.entries) if (value.tabId === tabId) this.entries.delete(ref);
  }
}
