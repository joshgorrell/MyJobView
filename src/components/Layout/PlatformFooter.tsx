import { ProfileAvatar, useBusinessCardPhoto } from './ProfileAvatar';
import { LogOut, MessageSquarePlus } from 'lucide-react';

interface PlatformFooterProps {
  onTellUs?: () => void;
  onOpenPreferences?: () => void;
  onSignOut?: () => void;
}

export function PlatformFooter({ onTellUs, onOpenPreferences, onSignOut }: PlatformFooterProps) {
  const businessCardPhoto = useBusinessCardPhoto(!!onOpenPreferences);
  const tellUs = onTellUs && (
    <button type="button" onClick={onTellUs}
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold tracking-wide text-secondary transition-colors hover:bg-surface hover:text-primary ${onOpenPreferences ? 'min-h-11' : ''}`}
      title="Tell the MyJobView team what you think">
      <MessageSquarePlus className="h-3.5 w-3.5" />
      Tell Us
    </button>
  );
  const signOut = onSignOut && (
    <button type="button" onClick={onSignOut}
      className="flex min-h-11 items-center justify-self-end gap-1.5 rounded-lg px-2 text-xs whitespace-nowrap text-secondary hover:bg-elevated"
      title="Sign out">
      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
      Sign Out
    </button>
  );
  if (onOpenPreferences) {
    return (
      <footer className="theme-chrome phone-navigation-footer shrink-0 border-t border-subtle bg-canvas">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
          <div className="flex items-center justify-start">
            <img src="/MJV_icon.PNG" alt="Powered by MyJobView" title="Powered by MyJobView" className="h-6 w-6 shrink-0 object-contain" />
            {tellUs}
          </div>
          <ProfileAvatar phone businessCardPhoto={businessCardPhoto} onOpenPreferences={onOpenPreferences} />
          {signOut}
        </div>
      </footer>
    );
  }
  return (
    <footer className="theme-chrome shrink-0 border-t border-subtle bg-canvas">
      <div className="mx-auto flex min-h-12 max-w-7xl flex-wrap items-center justify-center gap-x-3 px-4 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-6 lg:px-8">
        <div className="flex items-center gap-3 sm:col-start-2">
          <div className="flex items-center gap-2">
            <img
              src="/MJV_icon.PNG"
              alt="MyJobView"
              className="h-7 w-7 object-contain"
            />
            <span className="text-[11px] font-medium tracking-wide text-muted whitespace-nowrap">
              Powered by
            </span>
            <span className="text-[11px] font-semibold tracking-wide text-primary whitespace-nowrap">
              MyJobView
            </span>
          </div>
          {onTellUs && (
            <>
              <span className="h-4 w-px bg-elevated" aria-hidden="true" />
              {tellUs}
            </>
          )}
        </div>
        {signOut}
      </div>
    </footer>
  );
}
