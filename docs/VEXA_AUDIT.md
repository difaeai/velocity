# Vexa implementation and audit · 3 December 2026

Vexa’s mobile app and web desk now share the same social connections, private chat history and content pipeline. The live desk handles research, campaign management, outreach and publishing. A chat can discuss a brief, draft copy and commission a calendar piece for review. The piece’s actual status comes back into the conversation, including a failed job.

## Findings and changes

| Journey | Finding | Change |
| --- | --- | --- |
| Connect social profiles | The mobile connection screen simulated provider responses and invented follower totals. A second credential replaced the first. | Mobile reads the backend and opens the existing provider sign-in in the browser. The admin desk retains verified profiles on Facebook, Instagram, YouTube, TikTok, Threads, X and LinkedIn. One profile per platform receives upcoming work. Returning to a saved profile switches its associated sealed credentials atomically. Customer workspaces keep one connection per platform. |
| Discuss and resume work | Ask Vexa used a local intent interpreter and timers. There was no durable transcript of a discussion or the work it produced. | Home and Profile open private sessions. The server selects the signed-in owner and workspace. Follow-ups use recent turns and a running summary of older decisions. Sending the same request again reuses its result. A requested calendar draft is linked to its source turn and waits for approval. |
| Review work and settings | Several native tools reported a completed job or changed permissions using only phone memory. | The native agent entry points open the live authenticated web desks. Activity and notifications read recent calendar records. Approval settings, support and privacy open their applicable destinations. Web sign-in returns users to the requested Vexa page. |
| Separate accounts and workspaces | Drawer logout retained in-memory data. The SEO callables did not enter the caller’s workspace, and its customer navigation entry redirected away. | Both logout paths clear the store. Late payment reads check the signed-in account. SEO settings and reports use the workspace ownership check. Site reads use the existing public-page reader with redirect checks and a response-size limit. |
| Remove personal data | The original deletion flow omitted uploaded files, OAuth handoffs and some identifying payment fields. Its public instructions only described contacting support. | Profile asks for the account password, confirms recent authentication on the server, deletes private sessions, owned workspace collections, uploads and routing records, and removes personal details from retained payment records. Separate ride access is preserved for recognized shared identities. The public deletion page includes the in-app path and an email request link. |

## Verification

- Exercised the mobile Profile flow in Chromium using its Expo web build and a disposable Firebase identity. The test opened a saved conversation, rejected an incorrect deletion password, then accepted the correct one. It verified removal of the Auth identity, workspace, chat turn and uploaded receipt, and the return to sign-in. Auth, Firestore and Storage used local emulators. The test harness routed the app’s HTTPS requests locally.
- All 747 Social and Studio backend tests passed across 59 test files, including admin account switching, customer limits, conflicting workspaces, chat isolation, retry handling, long-chat memory, calendar task tracking and account deletion. Provider and language-model responses in these tests use fixtures.
- All 52 Firestore rules tests passed, including restricted reads of saved profiles and credentials. Built the web console and exported the Expo app for Android, iOS and web.
- Checked 36 local Vexa routes and 34 distinct same-site destinations referenced by the rendered pages. All returned successful responses. Verified the signed-out chat link retained its destination through login. Also checked 30 literal internal destinations in the Vexa source against route files, rewrites and public assets.
- Checked the existing public Vexa landing, privacy, support, deletion, studio login and connected-accounts URLs against the deployed site. These checks establish current reachability. The implementation and authenticated tests in this report apply to the local feature branch.

## Release verification still open

Live provider consent, token refresh and publishing on real accounts need a deployed backend and provider-authorized accounts. Live model response quality, store purchases, physical-device interaction and Apple or Google store review remain unverified. The Expo exports contain the JavaScript bundles used by native builds. Signed store releases require a separate release step.

Apple requires account deletion to be initiated from within an app that supports account creation. Google Play also requires a web resource for deletion requests. Vexa’s public resource is [Delete your Vexa account](https://velocityrides.app/vexa/delete-account). The relevant store guidance is available from [Apple](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion) and [Google Play](https://support.google.com/googleplay/android-developer/answer/13327111).
