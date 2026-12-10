import { supabase } from '../../lib/supabase';

export async function insertProposalItemsAtEnd<T extends { room_id: string | null }>(
  proposalId: string,
  rows: T[],
  options?: { defaultToNull: boolean },
) {
  if (!rows.length) return;

  const roomIds = [...new Set(rows.map(row => row.room_id))];
  const roomOrders = await Promise.all(roomIds.map(async roomId => {
    const items = supabase.from('proposal_line_items').select('sort_order').eq('proposal_id', proposalId);
    const roomItems = roomId === null ? items.is('room_id', null) : items.eq('room_id', roomId);
    const { data, error } = await roomItems.order('sort_order', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    if (error) throw error;
    return [roomId, (data?.sort_order ?? -1) + 1] as const;
  }));
  const nextOrders = new Map(roomOrders);
  const orderedRows = rows.map(row => {
    const sortOrder = nextOrders.get(row.room_id)!;
    nextOrders.set(row.room_id, sortOrder + 1);
    return { ...row, sort_order: sortOrder };
  });

  const { error } = await supabase.from('proposal_line_items').insert(orderedRows, options);
  if (error) throw error;
}
