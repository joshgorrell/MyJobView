type EquipmentRequirement = {
  description: string;
  quantity: number;
  unit: string;
  itemType: 'material' | 'labor';
  matchedProductId?: string | null;
  overrideQuantity?: number | null;
};

export function groupUnmatchedEquipment(rooms: { name: string; lineItems: EquipmentRequirement[] }[]) {
  const groups = new Map<string, {
    description: string;
    unit: string;
    quantity: number;
    rooms: Map<string, number>;
  }>();

  for (const room of rooms) {
    for (const item of room.lineItems) {
      if (item.itemType === 'labor' || item.matchedProductId) continue;
      const description = item.description.trim();
      const unit = item.unit.trim();
      const key = JSON.stringify([description.replace(/\s+/g, ' ').toLowerCase(), unit.toLowerCase()]);
      const group = groups.get(key) ?? { description, unit, quantity: 0, rooms: new Map<string, number>() };
      const quantity = item.overrideQuantity ?? item.quantity;
      group.quantity += quantity;
      group.rooms.set(room.name, (group.rooms.get(room.name) ?? 0) + quantity);
      groups.set(key, group);
    }
  }

  return [...groups.entries()].map(([key, group]) => ({ key, ...group, rooms: [...group.rooms.entries()] }));
}
