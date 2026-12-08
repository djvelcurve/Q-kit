# QKit UX audit and migration playbook for Dots and coding agents

Apply to a named Q-App or to the complete repository in incremental passes. Read AGENTS.md and kit/UX-CONTRACT.md first. The contract is authoritative.

## Mission
Improve the actual user experience, not just the engine. Inspect the built app and understand its primary journeys, existing data, QDN and transaction flows, shared QKit modules and tests. Rank friction by frequency, severity, financial/data risk and implementation effort.

- One obvious primary action per task. Intent-based labels, safe defaults, no redundant questions or unnecessary preflight.
- Immediate stateful feedback and disabled repeat clicks during writes. Distinguish local save, host approval, submission, confirmed chain and available resource. Verify the claimed result. Reconcile uncertain outcomes, never automatically resubmit.
- Preserve data and drafts. Explicit consent for costly or destructive actions. Actionable errors and progressive disclosure.
- Mobile touch targets, accessibility, focus, contrast and light/dark. Preserve app identity and working engine logic.
- Discoverable encrypted Q-Mail reporting via QKit.ux.bindReport. Use the host-injected published app name as the recipient, resolve its current owner at send time, remove hard-coded developer recipients and test missing context and name transfers; show preview and fees; never include private records, keys, screenshots or logs automatically.

## Execution
1. Inventory apps; prioritize active/published apps and financial/data-loss risks. Keep a per-app status and evidence log.
2. Build and run the existing baseline. Walk realistic phone and desktop journeys, first run and old data. Record pre-existing failures separately.
3. Produce a prioritized backlog with source references. Implement high-impact, low-risk improvements in small coherent commits, reusing QKit where suitable. Preserve backward compatibility.
4. Add meaningful regression tests for double clicks, cancellation, delayed/ambiguous replies, errors, offline, reload, old data, concurrent edits, chain confirmation and report preview as applicable.
5. Rebuild and inspect the actual publish artifact. Test the built artifact; keep generated files synchronized with source. Separate simulated tests from live Qortal evidence.
6. Open a separate PR per app. Summarize changes, tests, ZIP, remaining risks and next priorities. Do not publish on Qortal, send live mail, spend QORT or merge without explicit authorization. Do not mass-rewrite working apps.

A Dot may continue this workflow over successive work sessions if enabled and authorized. Work on one app or coherent batch at a time; update the evidence log after each pass. Do not claim that embedding QKit alone establishes compliance.
