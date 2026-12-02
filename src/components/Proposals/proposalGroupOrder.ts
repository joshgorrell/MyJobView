type GroupItem = { id: string; parent_item_id?: string | null; class_id?: string | null; sort_order?: number | null };

// Read-only ordering: sort parent blocks, never individual accessories across parents.
export function orderProposalGroup<T extends GroupItem>(items: T[], visible: T[], groupClasses: boolean, classLabel: (id: string) => string): T[] {
  const byId = new Map(items.map(item => [item.id, item]));
  const index = new Map(items.map((item, i) => [item.id, i]));
  function root(item: T): T {
    const seen = new Set<string>();
    let current = item;
    while (current.parent_item_id && !seen.has(current.id)) {
      seen.add(current.id);
      const parent = byId.get(current.parent_item_id);
      if (!parent || seen.has(parent.id)) break;
      current = parent;
    }
    return current;
  }
  const sorted = [...visible];
  sorted.sort((a,b) => {
    const ra = root(a), rb = root(b);
    if (groupClasses) {
      const left = ra.class_id || '', right = rb.class_id || '';
      if (left !== right) return !left ? -1 : !right ? 1 : classLabel(left).localeCompare(classLabel(right)) || left.localeCompare(right);
    }
    if (ra.id !== rb.id) return (index.get(ra.id) ?? 0) - (index.get(rb.id) ?? 0);
    if (a.id === ra.id) return -1;
    if (b.id === rb.id) return 1;
    return (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0);
  });
  return sorted;
}
