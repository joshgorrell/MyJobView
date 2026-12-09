import { useEffect } from 'react';

declare const __MJV_BUILD_VERSION__: string;

export function useTvBuildRefresh() {
  useEffect(() => {
    if (typeof __MJV_BUILD_VERSION__ === 'undefined' || __MJV_BUILD_VERSION__ === 'development') return;
    let stopped = false;
    let pending = false;
    let candidate = '';
    let reloading = false;
    async function check() {
      if (stopped || pending || reloading) return;
      pending = true;
      try {
        const response = await fetch('/mjv-build-version.json?t=' + Date.now(), { cache: 'no-store' });
        if (!response.ok || stopped) return;
        const data = await response.json();
        const version = data?.version;
        if (typeof version !== 'string' || !/^[0-9a-f-]{36}$/.test(version)) return;
        if (version === __MJV_BUILD_VERSION__) { candidate = ''; return; }
        if (candidate !== version) { candidate = version; return; }
        // Avoid repeated reloads if a CDN serves a new marker with old HTML.
        const key = 'mjv-tv-build-reload';
        try {
          const previous = JSON.parse(sessionStorage.getItem(key) || 'null');
          if (previous?.version === version && Date.now() - previous.at < 300000) return;
          sessionStorage.setItem(key, JSON.stringify({ version, at: Date.now() }));
        } catch { return; } // Without persistent guard, keep the display running.
        if (stopped) return;
        reloading = true;
        window.location.reload();
      } catch { /* keep the current display running during outages */ }
      finally { pending = false; }
    }
    void check();
    const timer = window.setInterval(check, 30000);
    window.addEventListener('online', check);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('online', check); };
  }, []);
}
