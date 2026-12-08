# QKit UX Contract — Intent-driven, State-aware UI
Mandatory standard for new and changed interactions in all Q-Apps. Independent of framework, theme and app identity.

**The user chooses the intended outcome. The app handles the technical mechanism and communicates the actual state.**

1. Intent first: verbs describe the result, not API actions, QDN services or storage slots. One clear primary action per task and state; secondary, destructive and expert actions have lower emphasis.
2. Smart defaults: infer safe choices, reuse known context, avoid redundant questions and unrelated preflight lookups. Keep essential validation and user authorization.
3. Stateful actions: show immediate feedback and an accessible progress label; prevent duplicate execution. Keep the action in place. Never leave a button looking idle during a write.
4. Verified success: distinguish locally saved, awaiting host authorization, submitted, chain confirmed and resource available. A resolved promise is not proof of final success. Uncertain is not failed: reconcile before retry, never auto-republish.
5. Safe by design: no hidden fees, publishing, deletion or overwriting. Preserve older backups and unsent drafts. Explicitly confirm costly and destructive actions as appropriate. Manual backups may use unique encrypted snapshots; automatic sync still handles conflicts safely.
6. Progressive disclosure: ordinary actions visible, technical details and overrides secondary. Show goal versus detected state without making the user set both.
7. Recovery: state the problem and next useful action in context. Keep drafts and existing data. Don't default to clearing storage. Timeouts after submission need status checks, not another transaction.
8. Mobile/accessibility: aim for 44 CSS px touch targets, generous spacing, accessible names for icons, visible focus, contrast and reduced motion. Do not rely on color alone.
9. Consistency: use shared terminology and action semantics while preserving app-specific design.
10. Built-in feedback: every released app offers an easily located Report a bug action in Help/About or error views. Preview an encrypted Q-Mail to the host-injected published app name (_qdnName). Resolve the current owner/public key at send time; do not hard-code a developer or use the signed-in user's name. Missing publication identity means no send. Never silently fall back to another recipient. Include the publication name and app version in the report. Disclose possible fees; require deliberate consent. No automatic logs, screenshots, account data, URLs containing secrets or private records. No telemetry.

## Write states
| State | Example | Behavior |
|---|---|---|
| ready | Back up now | Enabled |
| working | Saving… | Disabled; retain draft |
| awaiting approval | Confirm in Qortal | No duplicate |
| submitted | Waiting for confirmation… | Track existing attempt |
| confirmed | Backup confirmed | Verified inclusion if required |
| available | Ready to restore | Resource independently fetched if required |
| uncertain | Check status | Reconcile; do not auto-resubmit |
| rejected / failed before submission | Try again | Explain reason, retain inputs |

For Q-Mail, accepted publish means submitted, not delivered/read. Do not promise the host will display a dialog if a grant is active or connectivity is absent.

## Release checklist
- Walk the actual app at phone width, light/dark, first run and old data, empty state and return from background.
- Test double clicks, cancellation, delayed/ambiguous replies, errors, offline/missing capabilities, concurrent edits and confirmation as applicable.
- Check every action's wording, hierarchy, state, fee implications and recovery.
- Verify report preview, explicit consent, encrypted payload, canceled/failed/uncertain sends, no hidden private data.
- Separate mock results from live Hub/Go and chain tests. Record unverified behavior honestly.
- Existing apps adopt incrementally; embedding QKit does not itself make an app compliant.
