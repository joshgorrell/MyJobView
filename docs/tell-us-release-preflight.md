# Tell Us #1370 release preflight

Production read-only audit 2026-12-04: no public tell_us tables or functions; pg_cron, pg_net and supabase_vault installed. Source merge is not deployment.

## Release order (operator approval required)
1. Keep TELL_US_AI_INTAKE_ENABLED and TELL_US_AI_ENABLED false. Preserve legacy feedback delivery.
2. Compare migration history with main; apply missing migrations in repository order through approved release process. Verify private tables have RLS, no anon/authenticated grants, and service-only queue RPCs. Global control RPCs must reject non-global admins.
3. Provision Vault names tell_us_project_url and tell_us_service_role_key using platform operations; never print values. Verify cron jobs and worker HTTP results without logging report bodies.
4. Deploy investigation and notification workers, then send-mjv-feedback. Verify unauthenticated worker requests are rejected. Confirm TELL_US_FROM_EMAIL is a verified platform sender and system email provider is configured.
5. Configure platform-owned TELL_US_OPENAI_API_KEY, TELL_US_GITHUB_READ_TOKEN; keep TELL_US_REVIEW_ENABLED false until separately authorized. Confirm TELL_US_REPORT_AI_ALLOWED only after approval of redacted report processing.
6. In staging, enable intake with AI disabled: submit authenticated test report with attachment, confirm one outcome, original report and attachment, no receipt, retry and deadline fallback. Enable AI and verify redacted assessment. Test draft PR path separately with restricted write token and no merge permission.
7. Obtain production activation approval; enable intake, then AI environment gate and Global Admin control. Observe queue age, failed notifications, scheduler responses and provider delivery. No live test emails without approval.

## Rollback
Disable Global Admin AI and environment AI/review gates first. Keep workers running to drain accepted reports. If intake must revert to legacy, disable intake flag; do not drop queue tables or delete accepted reports. Investigate failed outbox rows before replaying to avoid duplicate provider delivery. Never auto-merge a corrective PR.

## Known limitations
Review remediation is restricted to literal UI text and allowlisted additive layout classes. CI snapshots do not establish functional correctness. Email retries use stable provider keys, not an unlimited exactly-once guarantee. Supabase preview branch capacity may prevent preview validation; isolated CI does not replace staging acceptance.

## Repeatable database audit
Run `psql -v ON_ERROR_STOP=1 -f scripts/tell-us-release-preflight.sql` as a platform operator against the intended project. All readiness rows must be true before intake activation. All private tables must have RLS enabled and no client grants; only global-control RPCs may grant authenticated execution, with their internal global-admin check. This audit does not establish Edge Function secret validity or email delivery.

2026-12-04 follow-up: legacy send-mjv-feedback active (version 26); both new workers absent, both Vault names absent, no Tell Us cron jobs. Keep legacy intake until coordinated deployment approval.
