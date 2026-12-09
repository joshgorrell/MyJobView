import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';

export function useBusinessCardPhoto(enabled: boolean) {
  const { profile } = useAuth();
  const [businessCardPhoto, setBusinessCardPhoto] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !profile?.id || profile.avatar_url) {
      setBusinessCardPhoto(null);
      return;
    }
    let cancelled = false;
    supabase.from('business_cards').select('photo_url').eq('user_id', profile.id).maybeSingle()
      .then(({ data }) => { if (!cancelled) setBusinessCardPhoto(data?.photo_url || null); });
    return () => { cancelled = true; };
  }, [enabled, profile?.id, profile?.avatar_url]);

  return businessCardPhoto;
}

export function ProfileAvatar({ onOpenPreferences, phone = false, businessCardPhoto }: {
  onOpenPreferences: () => void;
  phone?: boolean;
  businessCardPhoto: string | null;
}) {
  const { profile } = useAuth();
  const initials = profile?.full_name?.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || '?';
  return (
    <button
      type="button"
      onClick={() => {
        sessionStorage.setItem('mjv-preferences-tab', 'business-card');
        window.dispatchEvent(new Event('mjv-open-profile-settings'));
        onOpenPreferences();
      }}
      className={`relative w-11 h-11 ${phone ? '' : 'md:w-9 md:h-9'} flex-shrink-0 rounded-full border border-subtle bg-elevated text-brand font-semibold text-xs flex items-center justify-center overflow-hidden hover:ring-2 hover:ring-blue-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
      aria-label="Open profile and preferences"
      title={profile?.full_name ? `${profile.full_name} — Preferences` : 'Preferences'}
    >
      <span aria-hidden="true">{initials}</span>
      {(profile?.avatar_url || businessCardPhoto) && (
        <img
          key={profile?.avatar_url || businessCardPhoto}
          src={profile?.avatar_url || businessCardPhoto || ''}
          alt=""
          className="absolute inset-0 w-full h-full object-cover"
          onError={event => { event.currentTarget.style.display = 'none'; }}
        />
      )}
    </button>
  );
}
