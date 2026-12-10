import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Pencil, Plus } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { BusinessCard, Profile } from '../../lib/types';
import { getBusinessCardUrl } from '../../lib/businessCardLinks';
import { BusinessCardForm } from './BusinessCardForm';
import { BusinessCardFooter, BusinessCardIdentity, type CardBranding } from './BusinessCardIdentity';

export function ManagedUserBusinessCard({ user }: { user: Profile }) {
  const [result, setResult] = useState<{
    cards: BusinessCard[];
    branding: CardBranding | null;
    subdomain: string | null;
  }>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { id, organization_id: organizationId } = user;

  useEffect(() => {
    let current = true;
    async function load() {
      setError('');
      if (!organizationId) {
        setError('The user’s dealer is unavailable.');
        return;
      }
      try {
        const [cards, branding, dealer] = await Promise.all([
          supabase.from('business_cards').select('*').eq('user_id', id).or(`organization_id.eq.${organizationId},organization_id.is.null`)
            .order('is_active', { ascending: false }).order('updated_at', { ascending: false }).order('id'),
          supabase.from('company_settings').select('company_name, website, company_logo_url, business_card_banner_url, business_card_use_shared_banner').eq('organization_id', organizationId).maybeSingle(),
          supabase.from('organizations').select('subdomain').eq('id', organizationId).maybeSingle(),
        ]);
        if (cards.error || branding.error || dealer.error) throw new Error('Business card lookup failed');
        if (current) setResult({ cards: cards.data ?? [], branding: branding.data, subdomain: dealer.data?.subdomain ?? null });
      } catch {
        if (current) setError('The business card could not be loaded.');
      }
    }
    void load();
    return () => { current = false; };
  }, [id, organizationId, attempt]);

  function reload() {
    setResult(undefined);
    setError('');
    setAttempt(value => value + 1);
  }

  if (error) return <div role="alert" className="text-sm text-danger">
    {error} <button type="button" className="min-h-11 px-2 text-brand underline" onClick={reload}>Retry</button>
  </div>;

  if (!result) return <p role="status" className="text-sm text-muted">Loading business card…</p>;

  const { cards, branding, subdomain } = result;
  const card = cards.find(candidate => candidate.id === selectedId) ?? cards[0] ?? null;
  const published = card?.is_active && user.is_active;
  const actionClass = 'inline-flex min-h-11 items-center gap-2 rounded-lg border border-subtle px-3 text-sm font-medium hover:bg-surface';

  return (
    <section className="max-w-xl space-y-3" aria-label="Digital business card">
      {cards.length > 1 && <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
        Card
        <select value={card?.id} onChange={event => setSelectedId(event.target.value)}
          className="min-h-11 rounded-lg border border-subtle bg-surface px-3">
          {cards.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.full_name} · /{candidate.slug}</option>)}
        </select>
      </label>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-muted">{published ? 'Published' : card ? 'Unpublished' : 'Preview · No card created'}</span>
        {published && card && <a className={actionClass} href={getBusinessCardUrl(card.slug, subdomain)}
          target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" aria-hidden /> View public card</a>}
        <button type="button" className={actionClass} onClick={() => setEditing(true)}>
          {card ? <Pencil className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {card ? 'Edit card' : 'Create card'}
        </button>
      </div>
      <div data-theme-fixed className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#111c30] to-[#090f1d]">
        <BusinessCardIdentity
          fullName={card?.full_name || user.full_name}
          title={card?.title || ''}
          email={card?.email || ''}
          phone={card?.phone || ''}
          photoUrl={card ? card.photo_url : user.avatar_url}
          linkedinUrl={card?.linkedin_url}
          bannerUrl={card?.banner_url}
          company={branding}
        />
        <BusinessCardFooter company={branding} />
      </div>
      {editing && createPortal(<BusinessCardForm card={card} profiles={[user]} managedUser={user}
        onClose={() => setEditing(false)} onSuccess={() => { setEditing(false); reload(); }} />, document.body)}
    </section>
  );
}

