# TV Channels pilot

Electronic Life is the first dealer for the TV Channels pilot. The existing MyJobView Bolt deployment and Supabase project host the feature. Choose All Offices or a specific office per display. Office Sales shows attributed bookings and proposals. Company-wide sales imports and goals are available under All Offices. Office Production includes activity tied to that office through work orders, projects, or clock entries.

## Deploy in order

1. Apply `20261208170000_tv_display_pairing.sql`, `20261208171000_tv_production_snapshot.sql`, `20261208171500_tv_sales_snapshot_scope.sql`, and `20261208190000_tv_display_offices.sql` through the existing migration procedure. The pairing migration uses Supabase's existing pgcrypto extension.
2. Deploy the Sales snapshot function from the repo root to the existing project.

   ```sh
   supabase functions deploy tv-sales-snapshot --project-ref "$MJV_SUPABASE_PROJECT_REF" --use-api
   ```

   The function configuration in `supabase/config.toml` uses a device credential for authorization. Supabase supplies its existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the function. The existing web build uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. [Supabase function deployment](https://supabase.com/docs/guides/functions/deploy)
3. Publish the MyJobView project in Bolt. Open **All project settings → Domains & Hosting**, choose **Connect a domain you own**, and enter `tv.myjobview.com` on that project. In the authoritative DNS control panel for `myjobview.com`, create the explicit `tv` CNAME with the target Bolt displays and add any ownership TXT record Bolt requests. Keep the existing apex and dealer records. If the DNS provider asks for a proxy mode during verification, use DNS-only. Wait for Bolt to show the hostname as verified and confirm HTTPS serves the pairing page. [Bolt registrar setup](https://support.bolt.new/cloud/domains/third-party-guides)
4. Open the existing employee Sales TV and Production TV routes from a dealer hostname. Verify both load with employee access. Open a known business-card link and a public proposal link on the same deployment to confirm those routes still resolve.

## Sales TV proposal metrics

Awaiting Approval uses one cohort for the value and count. Proposals must have reached the customer, remain pending, and be within the current validity window. Existing portal and viewed records use the same submission evidence as emailed or physical deliveries.

Creation-to-submission and creation-to-approval average the events from the last 90 days. Active age runs from first submission through today for proposals still awaiting approval. Renewals extend the eligibility window. First submission is recorded prospectively, so older records without that timestamp can count as awaiting approval but are omitted from first-submission timing.

## Electronic Life acceptance

- Open [tv.myjobview.com](https://tv.myjobview.com) in a compatible browser and pair from **Dealer Admin → Company & Branding → TV Channels → Add Display**. Confirm the code is six digits, expires in about 10 minutes, and can be redeemed once. A display that has been inactive for 365 days needs a new pairing code.
- Compare Sales TV with the employee view around a month boundary. Include historical imports, sales credited to a rep other than the order creator, and a rep with a goal and no bookings.
- Compare Production TV with the employee view. Include active technician assignments, a work order scheduled after its start date, service request counts and descriptions, punchlist, and unsubmitted Test & Tune items.
- Rename, change channels, disable, enable, revoke, and remove the display remotely. Confirm a removed or revoked display can pair again with a fresh code. Verify its earlier device credential receives no data. Verify another dealer cannot list or change the display.
- Reload and restart a browser with persistent storage. Disconnect the device, confirm the stale-data state retains the latest successful snapshot, then restore connectivity. Check online and offline status after the heartbeat window.
- Check both channels at 1080p and 4K. Record browser, device model, OS version, display scaling, fullscreen behavior, and whether the browser restores the page after power cycling.

The automated browser fixture covers Chromium. Physical-device compatibility and extended operation need to be measured during the pilot. Start with the browser or media player Electronic Life will actually use. Include Safari or Edge and any Samsung, LG, Fire TV, Android TV, Google TV, or third-party Apple TV browser planned for deployment.

## Local validation

```sh
npm run typecheck
node tests/tv-channels/pairing-database.mjs
node --test tests/tv-channels/sales-snapshot.mjs
VITE_SUPABASE_URL=https://tv-fixture.supabase.co VITE_SUPABASE_ANON_KEY=test-key npm run build
node tests/tv-channels/display-browser.mjs
```

For an installed Chromium outside the Playwright cache, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its executable path.
