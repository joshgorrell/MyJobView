import { supabase } from '../../lib/supabase';

// Same catalog creation defaults used by ClassManager; RLS remains authoritative.
export async function createProposalClass(name: string, sortOrder: number) {
  const { data, error } = await supabase.from('proposal_classes').insert({
    name: name.trim(), color: '#3B82F6', sort_order: sortOrder, is_active: true
  }).select().single();
  if (error) throw error;
  return data;
}
