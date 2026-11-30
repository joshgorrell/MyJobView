export const websiteWidgetKinds = ['sales-lead', 'chat', 'service', 'feedback', 'portal', 'analytics'] as const;
export type WebsiteWidgetKind = typeof websiteWidgetKinds[number];

export function normalizeWebsiteOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('An HTTPS website origin is required');
  }
  return url.origin;
}

export function websiteWidgetEmbed(kind: WebsiteWidgetKind, publicId: string, assetOrigin: string, configOrigin: string): string {
  if (!websiteWidgetKinds.includes(kind) || !/^[a-zA-Z0-9_-]{16,128}$/.test(publicId)) {
    throw new Error('Invalid widget identifier');
  }
  const origin = normalizeWebsiteOrigin(assetOrigin);
  const config = normalizeWebsiteOrigin(configOrigin) + '/functions/v1/website-widget-config';
  return '<script async src="' + origin + '/website-widgets/' + kind + '.js" data-widget="' + publicId + '" data-config="' + config + '"></script>';
}

export function websiteWidgetAllowed(config: { enabled: boolean; allowedOrigins: readonly string[] }, origin: string): boolean {
  if (!config.enabled) return false;
  try {
    const normalized = normalizeWebsiteOrigin(origin);
    return config.allowedOrigins.some(value => {
      try { return normalizeWebsiteOrigin(value) === normalized; } catch { return false; }
    });
  } catch { return false; }
}

// Dealer-facing input only; runtime origin validation remains strict.
export function normalizeDealerWebsite(value: string): string {
  const trimmed=value.trim();
  return normalizeWebsiteOrigin(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)?trimmed:'https://'+trimmed);
}

// Expand only conventional .com/.net/.org apex and www pairs; other hosts stay exact.
// Runtime checks continue to use explicitly stored HTTPS origins.
export function dealerWebsiteOrigins(value: string): string[] {
 const origin=normalizeDealerWebsite(value);
 const url=new URL(origin);
 if(url.port || !/^(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.(?:com|net|org)$/.test(url.hostname))return [origin];
 const host=url.hostname.replace(/^www\./,'');
 return [origin,'https://'+(url.hostname===host?'www.'+host:host)];
}
