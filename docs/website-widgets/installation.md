# Dealer website widget installation (release candidate)

Do not install on a live website until the release is approved.

1. In MJV Admin > Integrations > Widgets, configure each desired widget separately.
2. Confirm the website address prefilled from Company Profile, or enter a different website address. Standard .com, .net and .org websites automatically include both www and non-www versions. Set routing, appearance and applicable portal or review destination.
3. Save. Once the platform runtime is released, enable the widget and copy its installation code.
4. Paste that widget's script into the HTML location where it should appear. Analytics is invisible and should be installed only once per page. No other widget is required.
5. Publish to a private test site first. Verify mobile and desktop rendering, customer submission, staff receipt, retry behavior and disabled behavior.
6. Disable a widget in MJV to stop its public runtime without editing website HTML.

## Platform operator release gates
Apply migrations in order and verify schema compatibility, deploy public edge functions with runtime disabled, publish widget assets with cross-origin module access, configure Turnstile site key and secret for approved domains, and validate staging. Enable WEBSITE_WIDGET_RUNTIME_ENABLED and VITE_WEBSITE_WIDGET_ACTIVATION only in the approved environment. Never expose service-role credentials in embed code.

Electronic Life pilot: use synthetic records and the private prototype only. Confirm each intake arrives in the intended MJV workflow and verify chat replies, portal authentication, and analytics. Obtain owner approval before connecting electroniclife.com. Roll back by disabling the global runtime and individual widget settings.

## Hosting acceptance
The asset host must return JavaScript MIME types and Access-Control-Allow-Origin: * for public /website-widgets/*.js modules. This is for static assets only; API responses must continue to enforce exact dealer origins. Verify headers against the actual staging host, since not all hosting providers honor public/_headers. Keep module caching short to allow compatible fixes.

## External hosting and troubleshooting

- Paste the generated script as HTML, not as visible text or into a rich-text editor. Keep both data-widget and data-config attributes unchanged. Place visual widgets in the page body at the desired location; install analytics only once per page.
- Approve the exact HTTPS origin of the private test website, including any nonstandard port. Preview domains and subdomains are separate origins. Do not approve unrelated domains.
- If your site uses Content Security Policy, allow the actual MJV asset origin for scripts, the configured API origin for connections, and Cloudflare Turnstile (https://challenges.cloudflare.com) for scripts and frames. The runtime uses shadow DOM styles; verify the site's style policy and any configured logo origin. Do not disable CSP globally.
- If a widget is missing, inspect browser network and console errors: confirm the script and runtime modules load, configuration returns success, and the widget is enabled. Configuration requests time out after 20 seconds. A failed load does not render an active form; reload after correcting the issue.
- On the private Electronic Life prototype, verify each visual widget at its intended page location and analytics once per page. Test both approved www and non-www origins if both serve the site. Do not publish to the live domain until acceptance is recorded.
