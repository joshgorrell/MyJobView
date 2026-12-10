# Electronic Life native business card pilot

## Existing infrastructure

Audited main at `2165007e` and the Electronic Life production card. The profile's first tab uses `UserPreferences` and `UserBusinessCardEditor`, which already support native URL sharing, copying, and editing. The public route is resolved in `App.tsx` through `businessCardLinks` and renders `BusinessCardPage`. Netlify currently sends an SPA shell for that route, so a signed-out crawler receives generic HTML metadata. `MyCardView` is wired to the app's legacy card tab. `BusinessCardManager` and `BusinessCardForm` support administration. `BusinessCardIdentity` supplies shared presentation. `LiveCardView` has no importers in the current application source.

The public page and legacy card flow have contact capture and delivery code. `send-business-card` reads a capture and uses a configured Twilio sending number. The legacy vCard and QR edge functions have separate serializers. The current vCard download requires name, email and phone and includes an external PHOTO reference. The share/link utility and QR paths should be reconciled after the device gate. This pilot calls neither edge function and creates no contact captures.

Production's anonymous card policy checks the card active flag. The public page requests all columns and the current public photo bucket uses profile-derived object paths. The live MJV database lacks the checked-in `get_business_card_branding` function and dealer artwork column. This is a deployment gap. The old card route and bucket still require a separate release audit for deactivation, exposed columns, public object access and branding. The pilot checks dealer, profile, employee and card state before returning its projection. It does not modify those policies or records.

## Pilot design and deployment

The temporary public `business-card-pilot` Supabase function resolves the single approved card from existing MJV rows. It sends an explicit projection with public card contact and branding fields. The test host renders the recipient page and Open Graph data on the server, serves the versioned JPEG and streams a vCard 3.0 with a folded, embedded JPEG. The pilot host is separate because the existing web host serves the SPA and the standard Supabase domain rewrites Edge Function GET responses with HTML content type. No database migration or third-party messaging credentials are required.

To rebuild the pilot artwork, use the current published avatar and dealer logo as ImageMagick inputs to `generate-artwork.sh`. The build packages JPEGs for the approved card only. A changed source URL or identity withdraws the stale preview, and a changed avatar withdraws the stale contact photo until the pilot is rebuilt. Pilot photos are keyed by source URL, so overwrite-in-place is not detected. Full production needs live derivative generation or invalidation keyed to asset revisions, narrow tenant-scoped lifecycle checks, consistent public QR URLs and rate protection. Retire the pilot host and function after device validation or when superseded.

Production uses the public card's existing phone field as the configured card contact number. The pilot does not substitute an office number for an employee's mobile number or invent a second employee number. Current approved office addresses are displayed and the first configured address is included in the contact file. Confirm the recipient app's handling of duplicate URL fields and its exact labels on devices.

## Platform documentation and hypotheses

| Area | Documented | Device evidence still required |
| --- | --- | --- |
| Web Share | The browser hands text, URLs or files to a share target in a secure context after a tap. `canShare` validates the payload. | Safari, Chrome, Samsung Internet and installed MJV behavior, including whether the selected Messages target preserves text with an image. |
| Sending identity | The messaging app manages the sending account. iPhone can use a phone number, an Apple Account email or a selected SIM line. | Actual sender number and direct replies on each messaging app. |
| Rich links | Apple reads Open Graph data and can display it in Messages. Google Messages has preview and RCS settings. | Unknown-sender behavior, bare URL vs image and link, cropping and delayed previews. |
| Delivery | iMessage and RCS support media. MMS depends on the carrier and plan. SMS carries text. | Android/iPhone cross-carrier RCS and MMS behavior, SMS fallback and whether the image and clickable URL both arrive. |
| Contact import | Apple's Contacts guide documents importing a tapped VCF attachment. Google Contacts documents selecting a VCF file. vCard 3.0 supports inline binary PHOTO. | What happens when tapping the website download, whether Files/Downloads is needed, and whether Apple, Google and Samsung Contacts retain the photo. |
| SMS scheme | Apple documents opening Messages with a recipient and excludes an SMS body from the URL scheme. | The pilot uses the share sheet and a clipboard fallback to avoid prefilled SMS URL scheme quirks. |

References

- [Apple Messages rich previews](https://developer.apple.com/documentation/technotes/tn3156-create-rich-previews-for-messages)
- [Apple SMS links](https://developer.apple.com/library/archive/featuredarticles/iPhoneURLScheme_Reference/SMSLinks/SMSLinks.html)
- [Apple Messages settings](https://support.apple.com/guide/iphone/set-up-messages-iph3d039b67/ios)
- [Apple Dual SIM](https://support.apple.com/en-us/109317)
- [Apple Contacts import](https://support.apple.com/guide/iphone/import-contacts-iph356499f31/ios)
- [Google Messages RCS](https://support.google.com/messages/answer/9487020)
- [Google Messages on Samsung](https://support.google.com/messages/answer/10324785)
- [Google Contacts import](https://support.google.com/contacts/answer/1069522)
- [Web Share specification](https://www.w3.org/TR/web-share/)
- [vCard 3.0](https://www.rfc-editor.org/info/rfc2426/)
- [vCard 4.0](https://www.rfc-editor.org/info/rfc6350/)
- [Supabase Edge Function limits](https://supabase.com/docs/guides/functions/limits)

## Physical-device acceptance

1. On the sender's phone open the pilot's `/share` path. Tap **Share My Card**, choose Messages, enter the recipient's number, review the text and press Send. Time the interaction from opening the pilot. For iMessage, check **Settings → Apps → Messages → Send & Receive → Start New Conversations From**. On dual-SIM devices confirm the line in the composer.
2. Use a recipient with no existing contact or message history for the first run. Capture the initial message before tapping anything. Verify the number, identifying text, preview or attachment and clickable public URL. Reply and verify the reply arrives on the sending phone.
3. On the recipient phone open the link and tap **Add to Contacts**. If prompted to download, try opening the VCF in Files or Downloads or importing it from Contacts. Save and reopen the contact to verify the photo, number, company, title, address, email and links. Capture actual screenshots with the recipient number redacted.
4. Repeat with the sender already saved. Compare the experimental **Share image and link** option when offered. If the target drops the link or files, record it and use **Share My Card** or **Copy message** as the fallback. Reopen the conversation later and verify identification.
5. Run all four iPhone and Android sender/recipient pairings as both known and unknown contacts. Use current and previous supported iOS, Pixel and Galaxy. Record exact model, OS, browser and version, messaging and contacts app, carrier, protocol, preview and screening settings, SIM identity, sender/reply result, contact photo result, steps and elapsed time. Include Safari, Chrome, Samsung Internet and the installed web-app context where applicable. Repeat with iMessage, RCS, MMS and plain SMS where supported. Mark unsupported combinations with the reason.

The live pilot address is provided in the PR and handoff. Physical device results and recipient screenshots are pending. Full integration, including the regular profile and mobile Quick Actions, requires review of those results and Electronic Life approval.
