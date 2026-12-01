# Platform Google Maps configuration

- Set `VITE_GOOGLE_MAPS_BROWSER_KEY` in the frontend build environment to an MJV-owned browser key restricted to approved web origins and required Maps JavaScript/Places APIs. This is a public browser credential, never a server secret.
- Set `GOOGLE_MAPS_SERVER_KEY` in Supabase Edge Function secrets to a separate server credential restricted to required Geocoding and Distance Matrix APIs. Deploy google-maps-proxy before switching clients.
- Keep legacy dealer configuration during transition. Verify two distinct dealer sessions, portal signup, live suggestions, manual override, and reverse geocoding before retiring legacy configuration.
- Never require a Google match to save an address. Missing credentials or outages must leave manual entry available.
- No credentials belong in source control. Deployment and live verification are separate from code merge.
