# Project memory

## Product intent & audience

- MyJobView is a dealer/job management platform with per-dealer workspaces served on subdomains (e.g., `elife.myjobview.com`).
- Public marketing homepage targets prospective dealers/visitors at `myjobview.com` / `www.myjobview.com`.
- Customer portal exists for end-users (login, password reset, signup); staff/dealer auth routes users to their dealer workspace.

## Brand personality & voice

- Production-grade marketing surface; polished and distinctive, not template-like.
- Trust-oriented: existing auth and routing must remain untouched and reliable.

## Visual design & UX direction

- Marketing homepage includes hero section, screenshot imagery in `public/marketing/`, navigation, and a prominent **Dealer Login** button wired to the existing staff sign-in flow and existing auth bridge (not a new flow).
- Homepage must render correctly at desktop and mobile widths.

## Decisions, constraints & rationale

- **Do not** rebuild/replace the existing auth system; **do not** change Supabase configuration, GoDaddy DNS, or dealer routing logic.
- Root domain and `www` render the marketing homepage; dealer subdomains are excluded and continue rendering the app.
- Cross-domain sign-in uses existing routes `/auth-bridge` and `/auth-callback`; other routes to preserve: `/login`, `/portal`, security onboarding, password flows, proposals, punchlist, signup, business card pages.
- PRs #1191/#1193 introduced the marketing homepage; GitHub `main` sync is the intended update path.
- Marketing screenshots must keep exact original filenames from the uploaded ZIP.
- **Supabase:** real project is the one ending `bqtsuzvuvqvgidipbsis`; Bolt DB panel was mistakenly linked to the "Techsafe" project (cause of the "missing secrets" confusion). Fix is for the user to disconnect and reconnect the panel to the correct project — never accept prompts to create a new database or warnings about data loss without stopping first.
- All 32 secrets (GOOGLE_MAPS_SERVER_KEY, Resend, QuickBooks, RingCentral, TechSafe, Turnstile, etc.) verified intact in the real Supabase project. App reads secrets from Supabase at runtime, not the Bolt panel; Bolt only shows secret names, never values.
- Secrets can be managed via Bolt panel or Supabase dashboard (Edge Functions > Secrets); both apply to the same secrets once the panel points at the correct project.

## Open questions & assumptions

- ZIP screenshot filenames remain unknown (ZIP unreadable in workspace).
- GitHub connection not detected in workspace; sync method needs user confirmation.
- Verification target unclear: live `myjobview.com` vs. Bolt preview URL.
- User expects an issue report before any changes beyond sync and screenshot placement.
- Pending: whether to re-verify that specific secrets (e.g., `GOOGLE_MAPS_SERVER_KEY`) are read correctly by server functions after the panel reconnect.