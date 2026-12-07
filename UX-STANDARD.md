# QKit UX Standard — Intent-driven interaction

**Normative for all Q-Apps in this ecosystem.** Applies to new features, bug fixes, redesigns and releases; visual identity stays app-specific.

> Users express intent; software handles implementation. Ask users to decide only when the choice materially affects their desired outcome, costs, privacy, security or data.

German: Der Nutzer äußert seine Absicht. Die Software übernimmt die technische Umsetzung. Entscheidungen werden nur dann verlangt, wenn sie Ergebnis, Kosten, Privatsphäre, Sicherheit oder Daten tatsächlich beeinflussen.

## 1. One intent, one obvious action
- Use a single dominant primary action per task or screen, labelled by its outcome (verb + object). Secondary actions must look secondary.
- A button labelled Save, Publish, Send, Join or Start must initiate that action directly. Do not send the user to another screen or require a redundant choice. Use Details/Settings when opening a screen is the actual action.
- Preload/cache required non-sensitive prerequisites where safe. Do not put optional network searches, background maintenance or extra permission prompts on the critical path. Essential validation and platform authorization remain mandatory.
- Resolve safe, equivalent technical alternatives automatically. Prefer reversible, non-destructive defaults. For example, an explicit backup can create a new private immutable revision instead of overwriting another device's data. Explain consequences when versions diverge; retain the archive.
- Do not silently substitute a different recipient, cost, data visibility, permission scope or destructive action. Ask before meaningful irreversible changes and show all relevant fees before approval. Never bypass Qortal confirmation or existing account/role restrictions.

## 2. State-aware actions and truthful feedback
Every asynchronous action has an explicit lifecycle, rendered from shared operation state, not from individual button timers:
- **Ready**: specific label and actionable prerequisite guidance.
- **Working / authorizing**: immediately acknowledge click, update label, set aria-busy, prevent duplicate submissions across all entry points; show what is happening next to the button.
- **Submitted / pending**: a transaction acknowledgement is not a confirmed block. Retain the operation identifier, signature if available, account, target and snapshot revision; verify the exact transaction using supported APIs. Do not treat QDN resource visibility, a timeout or a resolved promise as proof of blockchain confirmation. Distinguish chain confirmation from actual content availability.
- **Confirmed / complete**: show success only with the appropriate evidence (local durable write, confirmed transaction, verified remote read, etc.). Reflect new state and timestamp; do not mark edits made after the snapshot as saved.
- **Failed / cancelled / unknown**: explain what happened in ordinary language and offer one safe next action. Unknown submission status is not a failed transaction; reconcile first, do not automatically resubmit a fee-bearing or irreversible request. Cancellation of waiting does not imply cancellation on chain.
- Recover pending operations after navigation, reload or temporary disconnect. Keep feedback visible until resolved, with an accessible text status. Avoid transient toasts as the only evidence for important actions.

Example: Back up now → Saving backup… → Waiting for confirmation… → Backup confirmed. While pending, any retry checks the existing operation rather than creating a second paid publish.

## 3. Progressive disclosure and adaptive defaults
- Put the user's goal before technical controls; infer observable state where supported, clearly label uncertainty. Do not ask for the same concept twice. Keep necessary expert overrides in an advanced section, with the effective setting visible.
- Keep common paths short and one-handed on phones. Show rare settings, diagnostics, optional details and destructive actions only in the relevant context.
- Preserve work in progress when leaving a screen. Local autosave should be explicit; batch eligible changes into one network publish where appropriate, respect the user's autosave preferences and show pending local vs remote state.
- Give every icon an accessible name; pair ambiguous icons with text. Use consistent semantic colors, visible keyboard focus, sufficiently large touch targets (aim for at least 44 CSS px), safe-area spacing and reduced-motion support. Never communicate important state through color alone.
- Provide an easy escape route without losing input. Keep destructive actions separated from primary actions. Use contextual confirmation for materially risky actions, not routine reversible edits.

## 4. Qortal-specific safeguards
- QKit is the shared platform layer, not a visual UI kit. Reuse its bridge, dialogs, error codes, capability checks and busy helpers rather than inventing competing flows. QKit.ui.busy only protects the lifetime of the passed promise; for persistent transactions the application must own the complete operation lifecycle and guard across views.
- Preserve account ownership, encryption, consent and admin-only rules. Background extras may not delay or conceal the primary action, and must never introduce unexpected transactions for non-admins.
- Treat offline, unsupported, rejected, timed-out, submitted and chain-confirmed as distinct outcomes. On uncertain node or Hub behavior, expose the limitation honestly.
- No silent overwriting of other devices' data; use unique immutable identifiers where the data model supports them, and maintain compatible archive discovery.

## 5. Release acceptance checklist
For every changed user workflow, inspect the real UI on a mobile viewport and desktop where applicable. Test the built artifact, not only the engine.
- Can a new user identify the intended next action without knowing Qortal internals?
- Is the primary action labelled accurately, reachable with one tap and visually distinct?
- Does the same action behave consistently from every entry point?
- Are rapid double clicks, concurrent views, reloads and delayed answers safe?
- Are working, submitted, confirmed, cancelled, error and unknown states distinguishable and accessible?
- Does a network timeout avoid duplicate paid actions and preserve user data? Are fees and permission boundaries preserved?
- Do old user data, empty states, offline mode, small screens and supported languages work?
- Are the actual relevant transaction and content availability checks tested with mocks and, when possible, real Qortal Go/Hub? Report unverified live behavior explicitly.

## 6. Implementation policy
These are requirements for new and changed flows, not a claim that existing apps already comply. Audit existing apps incrementally; prioritize daily tasks, transactions, publishing, payments and data loss risks. Keep visual design independent. When the rule conflicts with security or platform requirements, preserve safety and explain the constraint. Do not release an untested workflow merely because its underlying engine passes.
