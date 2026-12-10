# Project memory

## Product intent & audience

- MyJobView is a dealer/job management platform with per-dealer workspaces on subdomains (e.g., `elife.myjobview.com`); public marketing homepage at root/`www`.
- Customer portal for end-users (login, password reset, signup); staff/dealer auth routes to dealer workspace.

## Brand personality & voice

- Production-grade, polished marketing surface; trust-oriented — existing auth and routing must stay untouched.

## Visual design & UX direction

- Homepage: hero, screenshots in `public/marketing/`, navigation, prominent **Dealer Login** button wired to existing staff sign-in/auth bridge (not a new flow); responsive at desktop and mobile.

## Decisions, constraints & rationale

- **Do not** rebuild auth; **do not** change Supabase config, GoDaddy DNS, or dealer routing. Root/`www` = marketing homepage; dealer subdomains excluded and serve the app.
- Cross-domain sign-in uses `/auth-bridge` and `/auth-callback`; preserve routes: `/login`, `/portal`, security onboarding, password flows, proposals, punchlist, signup, business card pages.
- PRs #1191/#1193 introduced the homepage; GitHub `main` sync is the intended update path; screenshots keep exact original ZIP filenames.
- Real Supabase project ends `bqtsuzvuvqvgidipbsis`; Bolt DB panel was mistakenly linked to "Techsafe" project — user must reconnect the panel; never accept new-database/data-loss prompts.
- Secrets audit complete (155 server functions checked): all 32 existing secrets verified intact. Panel showing "no value" is expected — values are write-once/hidden; some secrets are just true/false feature flags; the six `SUPABASE_*` entries are platform-managed and untouchable.
- ~30 missing secrets are optional; absent = feature silently off, nothing broken: Twilio SMS (texts disabled), VAPID web push, OpenAI (voicemail transcription + "Tell Us" AI summaries), `SEND_EMAIL_HOOK_SECRET` (custom auth email), Smart Intake automation, TechSafe partner authorization, billing sandbox flags (live billing uses per-dealer keys stored in-app), and scheduler cron secrets (dormant jobs 401 and refuse to run).
- Secrets manageable via Bolt panel or Supabase dashboard (Edge Functions > Secrets); app reads them at runtime, panel shows names only.
- Pending security items from audit: rotate the Google Maps browser key (was pasted into chat = exposed; change only in Google Cloud, then new key to env file) and enable leaked-password protection in Supabase auth settings.

## Open questions & assumptions

- ZIP screenshot filenames remain unknown (ZIP unreadable in workspace).
- GitHub connection not detected in workspace; sync method needs user confirmation.
- Verification target unclear: live `myjobview.com` vs. Bolt preview URL.
- User expects an issue report before any changes beyond sync and screenshot placement.
- Awaiting user's list of which dormant features they actually use (SMS, push, transcription, background jobs, TechSafe partner auth, sandbox billing) to produce a name-by-name fill-in secrets checklist.
- Whether to re-verify specific secrets (e.g., `GOOGLE_MAPS_SERVER_KEY`) read correctly after panel reconnect.