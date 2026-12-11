# Portfolio Publisher MCP

Portfolio Publisher MCP is a local Model Context Protocol server for inspecting and preparing projects for the `anshul.ai` Lab page.

In plain English: it gives an AI assistant a safe control panel for the portfolio. Instead of editing random files, the assistant can call specific tools such as "list Lab projects" or "check missing screenshots."

## Current Status

This version is mostly read-only. It can inspect the Lab page, validate screenshot paths, and suggest future projects. It can stage review artifacts under `portfolio-publisher-mcp/generated/` and apply one publish-ready staged card through a confirmation-and-token-gated tool.

Before using a publishing tool, call `inspect_lab_surface`. It confirms that the configured legacy Lab card registry still exists. If it returns `migration-required`, publishing remains intentionally paused: the server will not guess how to modify a replacement page or write to it. Choose the replacement card registry and migrate the parser, artifact format, tests, and controlled-apply safeguards together.

When the legacy surface is retired, call `create_portfolio_migration_decision_packet` for a concise, read-only owner comparison of known current portfolio registries. It presents verified source fingerprints, planning readiness, local-route evidence, and known scoped work side by side, but never ranks or selects either target, changes the target, or enables publishing. Use `inspect_portfolio_migration_options` when you need the underlying detailed diagnostics.

For a non-technical owner, call `create_portfolio_migration_brief` to receive the same discovery evidence as a copy-ready Markdown decision brief. It lists the retired target, detected candidates, per-card schema coverage, current entry counts, representative cards, local route evidence (including missing route files), each candidate's migration-planning readiness, a compact count of known migration work (field additions, incomplete cards, blocked routes, and renderer gaps), and a SHA-256 fingerprint of each reviewed local registry, while keeping writes disabled. The work count is an inventory, not a target recommendation. Re-run the brief immediately before approving a migration so the fingerprint binds the decision to the source currently under review. External links are identified but never contacted.

After choosing a candidate in the brief, call `verify_portfolio_migration_candidate` with its candidate ID and the displayed `sha256:<digest>` fingerprint. It rechecks the local source without writing or selecting a publishing target. A `verified` result confirms the source has not drifted since review; use its `planningReady` and `planningBlockers` fields before beginning target-specific planning. A mismatch means re-run the brief and review the current source before any migration work begins.

When a reviewed candidate is verified and planning-ready, call `create_portfolio_migration_planning_packet` with the same candidate ID and fingerprint. It gives the owner a read-only, source-bound implementation handoff: legacy fields to add, incomplete cards, blocked local route samples, renderer gaps, and the required parser/artifact/test/safety migration sequence. It never chooses the target, authorizes implementation, or enables writes; source drift or readiness blockers return a safe non-ready result instead.

## Tools

- `inspect_lab_surface`: reports whether the configured Lab card registry is ready for publishing or requires a deliberate migration after a portfolio-page change.
- `inspect_portfolio_migration_options`: read-only discovery of known current portfolio card registries when the legacy Lab surface requires migration; it reports each found registry's SHA-256 source fingerprint, per-entry schema and renderer-field coverage (including concise, block-body, `async`, and optional-chaining map callbacks), current entry counts, up to three representative cards, local route coverage, a machine-readable legacy-card field mapping that distinguishes fields which can be copied, derived, or must be added, and a non-recommendatory count of known migration work. It explicitly reports that none are compatible until a deliberate schema and safety migration is complete.
- `create_portfolio_migration_decision_packet`: produces a read-only owner-facing decision comparison from the current migration diagnostics. It lists every candidate's source, route, exact fingerprint, planning readiness, known work count, and local-route coverage, plus a checklist for making an explicit choice. It does not rank candidates, choose one, enable writes, or expose publishing authorization.
- `create_portfolio_migration_brief`: owner-friendly, read-only Markdown comparison of migration candidates; it never chooses a target, writes source, or enables publishing.
- `verify_portfolio_migration_candidate`: read-only confirmation that an owner-reviewed candidate still matches its SHA-256 source fingerprint, with current migration-planning readiness and blockers; it never selects a target or enables publishing.
- `create_portfolio_migration_planning_packet`: read-only, fingerprint-bound implementation handoff for one verified, planning-ready candidate. It enumerates current migration work and the required safety sequence, but never selects a target, approves migration, or enables writes.
- `list_lab_projects`: lists the projects currently shown on `/lab`.
- `inspect_lab_format`: explains the current Lab card format and conventions.
- `validate_lab_assets`: checks whether screenshot paths point directly to non-empty, structurally valid image files inside `public/`. It verifies the container structure for PNG, JPEG, GIF, WebP, and AVIF files up to 20 MB, so a filename or spoofed magic header alone cannot make an asset publish-ready. Traversal and unsupported URL-style path syntax are reported as `invalid-image-path`, symbolic links as `symlink-not-allowed`, directories as `not-a-file`, empty placeholders as `empty-file`, over-limit images as `image-too-large-to-validate`, and malformed or mismatched image bytes as `invalid-image-content`.
- `validate_lab_routes`: checks local Lab project routes without contacting external URLs; traversal and unsupported URL-style path syntax are reported as `invalid-route-path` rather than treated as publish-ready routes.
- `list_screenshot_queue`: lists projects that need screenshots, capture targets, suggested image paths, and blockers.
- `create_screenshot_capture_plan`: creates an owner-friendly Markdown checklist for missing Lab screenshots, grouped by ready and blocked captures.
- `draft_lab_project_card`: creates a read-only Lab card draft with a slug, suggested screenshot path, route, icon component, and copy-pasteable project object.
- `create_lab_card_patch_preview`: creates an owner-reviewable Markdown patch preview for adding one Lab card, including the object snippet, icon requirement, files to prepare, warnings, and verification command.
- `create_lab_card_patch_artifact`: creates a structured, read-only patch artifact with a unified diff, icon requirement, files to prepare, warnings, and verification command.
- `validate_lab_card_patch_artifact`: creates and validates a structured, read-only Lab card patch artifact against current Lab projects, optional icon input, icon/import requirements, route files, and screenshot files.
- `stage_lab_card_patch_artifact`: writes a validated Lab card patch handoff and `.patch` file into `portfolio-publisher-mcp/generated/` for owner review. It refuses blocked patches and requires `allowNeedsPrep: true` before staging patches that still need route, screenshot, or icon prep.
- `preview_lab_card_update`: creates a strictly read-only, exact-match preview for changing only an existing card's `url` and/or `image`. It rejects missing, ambiguous, and no-op requests, returns a one-card unified diff, and recomputes route/screenshot/icon readiness for the proposed card without writing source or generated artifacts.
- `stage_lab_card_update_artifact`: writes a publish-ready existing-card update preview as separate `.patch`, Markdown handoff, and source-bound JSON manifest files under `generated/`. It never edits the Lab page.
- `validate_staged_lab_card_update`: read-only validation for an existing-card update artifact. It checks that the exact current Lab source matches the manifest checksum and that the manifest, patch, and handoff still recreate the same one-card update. A ready result returns a fresh source-bound review token for controlled apply.
- `rehearse_staged_lab_card_update`: produces a read-only, token-free go/no-go rehearsal for one staged existing-card update. It checks artifact integrity plus current route, screenshot, and icon readiness without granting controlled-apply authorization.
- `apply_staged_lab_card_update`: applies exactly one staged, publish-ready existing-card URL and/or screenshot update only after `confirm: true` and an exact fresh review token. It locks the Lab page, revalidates artifact/source/readiness under that lock, replaces the file atomically, verifies the exact updated fields, retains the review artifacts, and does not commit or publish.
- `discard_staged_lab_card_update`: deletes one existing-card update artifact's exact `.patch`, Markdown handoff, and JSON manifest only after `confirm: true`; it never edits the Lab page.
- `list_staged_lab_card_updates`: read-only inventory for staged existing-card update bundles. It reports current ready, stale, invalid, and incomplete artifacts plus live route/screenshot/icon readiness; supports exact `status`, machine-readable `reason`, and `publishReadyAfterApply` filters plus deterministic `limit`/`cursor` pagination; and never returns controlled-apply review tokens.
- `create_staged_lab_card_update_review_report`: renders the same filtered and optionally paginated existing-card update queue as an owner-friendly Markdown brief, including artifact paths, changed fields, issues, and next steps without changing files or returning controlled-apply review tokens.
- `select_next_staged_lab_card_update`: deterministically selects the first staged existing-card update that still passes its live read-only rehearsal, returning its safe inventory record plus that rehearsal. It reports review-ready and apply-ready queue sizes, never changes files, and never issues a controlled-apply review token.
- `create_next_staged_lab_card_update_packet`: selects the first currently ready staged existing-card update and creates a copy-ready Markdown packet with the current/proposed cards and review checklist, without changing files or issuing a review token.
- `verify_lab_card_update_closeout`: performs a read-only post-apply closeout for one existing-card URL and/or screenshot update. It confirms exactly one matching card is listed, rechecks route/screenshot/icon readiness, reports whether Git changes are clean or limited to `app/lab/page.tsx`, checks the Git diff for whitespace errors, and optionally runs the existing non-mutating smoke suite with `runSmoke: true`.
- `list_staged_lab_card_patches`: lists pending staged patch artifacts with their current review status, machine-readable stale/invalid/incomplete reason codes, live route/screenshot/icon readiness, file paths, and owner next step. Optional exact-match `status`, `reason`, and `publishReadyAfterApply` filters combine with AND semantics so owner tooling can request one recovery or publish queue. Optional `limit` and slug `cursor` arguments page the filtered queue deterministically without changing aggregate counts. It recomputes readiness from current local files, keeps the handoff's historical readiness as a separate field, and identifies incomplete `.patch`/Markdown pairs without changing files.
- `create_staged_lab_card_review_report`: renders the same filtered and optionally paginated staged queue as an owner-friendly Markdown brief. It includes aggregate/page context, artifact paths, blockers, issues, and next steps without changing files or returning controlled-apply review tokens.
- `select_next_staged_lab_card_publish`: deterministically selects the first currently publish-ready staged card and returns its safe inventory record plus a live read-only rehearsal. It reports the publish-ready queue size, never changes files, and never issues a controlled-apply review token.
- `create_next_staged_lab_card_publish_packet`: turns that same deterministic selection into a copy-ready Markdown packet for a non-technical owner. It combines card copy, live readiness, a structured `reviewFiles` manifest with current existence checks, an approval checklist, the safe apply sequence, and verification guidance without changing files or exposing controlled-apply authorization.
- `verify_lab_card_publish_closeout`: performs a read-only post-apply closeout for one Lab card. It confirms exactly one matching card is listed, rechecks route/screenshot/icon readiness, reports whether Git changes are clean or limited to `app/lab/page.tsx`, checks the Git diff for whitespace errors, and optionally runs the existing non-mutating smoke suite with `runSmoke: true`.
- `validate_staged_lab_card_patch`: checks that a staged patch and handoff exist, contain exactly one Lab card addition targeting `app/lab/page.tsx`, match each other, still match the current projects-array insertion point, and refer to the requested project before manual review or application. It returns a source-bound `reviewToken` for future controlled-apply workflows plus `staleReason` (`source-drift` or `already-applied`) and `invalidReason` (`artifact-integrity` or `invalid-project-name`) when applicable.
- `rehearse_staged_lab_card_publish`: produces a read-only, one-project go/no-go rehearsal using the current staged pair plus live local route, screenshot, and icon import/export checks. It never issues an apply token or changes files; a ready rehearsal tells the owner the exact validate, review, controlled-apply, smoke-test, and diff-review sequence.
- `apply_staged_lab_card_patch`: applies exactly one publish-ready staged card to `app/lab/page.tsx` after `confirm: true` and an exact, freshly validated `reviewToken`. It uses an exclusive single-writer lock, rechecks the source-bound token and live route/screenshot/icon readiness while holding that lock, writes atomically, verifies the card after insertion, retains the staged artifacts, and does not commit or publish. Companion prep may be completed after staging; controlled apply uses current files rather than the handoff's historical readiness line.
- `discard_staged_lab_card_patch`: deletes one project's exact staged `.patch` and Markdown handoff pair after `confirm: true`, without changing portfolio source files.
- `inspect_lab_thumbnail_icons`: checks Lab card icon usage against Lab page imports and `LabThumbnails.tsx` function or constant exports.
- `create_lab_thumbnail_icon_report`: creates an owner-friendly Markdown report for Lab thumbnail icon coverage, missing prep, and cleanup candidates.
- `publish_readiness_check`: checks whether Lab projects have the basics needed for publishing—including non-empty screenshots, routes, and thumbnail icon presence/import/export (supports exact name, slug, or partial match via `projectName`).
- `publish_readiness_report`: returns a human-readable Markdown publish-readiness report with the same route, screenshot, and thumbnail icon checks (supports exact name, slug, or partial match via `projectName`).
- `create_publish_handoff`: creates a copy-pasteable Markdown handoff with readiness status, screenshot tasks, and owner next actions.
- `create_project_publish_brief`: creates a concise one-project Markdown brief with Lab card copy, blockers, files to check, and next actions. If `projectName` is omitted, it uses the current top-priority project.
- `create_lab_publish_digest`: creates a short Markdown digest of the current Lab inventory, readiness totals, route coverage, screenshot coverage, and next owner action.
- `audit_lab_card_copy`: reviews Lab card names, taglines, statuses, image path conventions, route slugs, and duplicate slugs.
- `create_lab_copy_audit_report`: creates an owner-friendly Markdown report from the Lab card copy audit.
- `prioritize_publish_tasks`: ranks Lab projects by the next practical publishing task, including blockers, screenshot targets, and owner-facing actions.
- `suggest_next_lab_project`: suggests technically distinct future Lab projects.

## Run Locally

From this folder:

```bash
npm run smoke
```

The smoke command first runs focused lifecycle tests against disposable miniature repositories, then runs a non-mutating MCP protocol, schema, and readiness suite against the real local project. If the real site has retired the legacy Lab registry, the real-project portion verifies the migration-required diagnostic instead of attempting the obsolete publishing workflow. The disposable fixtures own staged tamper, lock contention, review-token mismatch, apply/replay, rehearsal, and discard safety coverage, so smoke verification never edits the real Lab source or creates real lock and screenshot fixtures. Migration diagnostics recognize concise, block-body, `async`, optional-chaining, and static quoted bracket field access (for example, `project["name"]` or `project?.["name"]`), plus static quoted object keys (for example, `{ "name": "Example" }`); dynamic computed access remains intentionally unrecognized.

To start the MCP server:

```bash
npm run start
```

The server communicates over stdio using JSON-RPC MCP messages.

## Safety Model

This version reads only approved paths:

- `app/`
- `app/lab/page.tsx`
- `public/`
- `portfolio-publisher-mcp/`

It writes generated review artifacts under:

- `portfolio-publisher-mcp/generated/`

The controlled apply tool may also write exactly:

- `app/lab/page.tsx`

It refuses blocked paths such as:

- `.env`
- `.git`
- `node_modules`
- `.next`
- `dist`

Write-capable tools keep this same approach: narrow tools, explicit file targets, no arbitrary shell commands, no secret access, and owner-reviewable artifacts before source edits.

Start with `list_staged_lab_card_patches` to see every pending review artifact and prioritize items that are publish-ready under current local route, screenshot, and icon checks. Its `publishReadyAfterApply` value is live; `handoffPublishReadyAfterApply` preserves what the staged handoff said when it was created. Run `rehearse_staged_lab_card_publish` for the selected project to inspect the same current readiness without changing files or issuing a token. Complete any companion prep without restaging the unchanged card, then rehearse again. When the rehearsal is ready, run `validate_staged_lab_card_patch` with the project name. A `ready` result means the artifact is one exact card-only diff, matches its handoff, and still matches the current insertion context. Review the handoff and diff, then pass that fresh result's token to `apply_staged_lab_card_patch` with `confirm: true`. The apply tool recomputes live route, screenshot, and icon readiness while holding its single-writer lock and refuses any current blocker, even when the staged handoff once said it was publish ready. It also returns `apply-locked` rather than competing with another controlled apply; retry after that apply finishes. The `reviewToken` changes when either the patch or current Lab source changes and is checked again under the apply lock; it does not replace human review of the card copy or diff.

Automation should branch on the staged status and reason fields instead of parsing human-readable issue text. `staleReason` distinguishes `source-drift` from `already-applied`; `invalidReason` distinguishes general `artifact-integrity` failures from an inventory handoff with a `missing-handoff-title`; and `incompleteReason` identifies `missing-patch` or `missing-handoff`. Non-applicable reason fields are `null`. Pass `status` (`ready`, `stale`, `invalid`, or `incomplete`), any documented reason code, `publishReadyAfterApply` (`true` for the live publish queue or `false` for blockers), or a combination to request an exact queue; combined filters use AND semantics and invalid values are rejected. Pass `limit` from 1 to 100 to cap returned `items`, and pass the previous response's `pagination.nextCursor` as `cursor` to continue after that slug in deterministic order. `totalChecked` reports the complete staged inventory inspected before filtering; `checked`, scalar counts, and zero-filled grouped `reasonCounts` describe the full filtered queue before pagination; `returned`, `pagination`, and `items` describe the current page. A missing `limit` preserves the historical behavior of returning all filtered items.

For owner review outside raw JSON, call `create_staged_lab_card_review_report` with the same `status`, `reason`, `publishReadyAfterApply`, `limit`, and `cursor` arguments. The response keeps machine-readable filter and pagination metadata next to a copy-ready `markdown` brief; use `pagination.nextCursor` to render the next page. The report is read-only and deliberately omits controlled-apply review tokens.

For the shortest safe weekly workflow, call `select_next_staged_lab_card_publish`. It uses the same deterministic slug ordering and live readiness checks to choose one card, then embeds `rehearse_staged_lab_card_publish` guidance for that selection. An `empty` result means no staged card currently passes both staged validation and live route, screenshot, and icon checks; inspect the inventory rather than applying anything. A `ready` result is still a review handoff, not approval to write: review its files and follow the rehearsal sequence to obtain a fresh token through `validate_staged_lab_card_patch` before controlled apply.

When the owner needs a review document instead of raw selection JSON, call `create_next_staged_lab_card_publish_packet`. Its Markdown selects the same first publish-ready card and lays out the staged patch and handoff, Lab destination, route, screenshot, icon definition, card copy, readiness, approval checklist, controlled-apply sequence, and smoke command. The structured `reviewFiles` array records each local review path and whether it currently exists, while `allReviewFilesExist` provides one automation-safe summary; the Markdown shows the same verified/missing state. An empty packet returns no review files and explains that readiness or recovery work must happen first. The packet is strictly read-only and deliberately omits controlled-apply authorization; validate only after the owner approves the reviewed files.

After controlled apply, call `verify_lab_card_publish_closeout` with the project name and `runSmoke: true`. The closeout only reports `ready` when exactly one matching card exists, its route/screenshot/icon checks pass, Git is clean or limited to the expected Lab page change, `git diff --check HEAD` finds no whitespace errors, and the non-mutating smoke suite succeeds. It reports unrelated files and every blocker explicitly; it does not commit, push, or publish.

For an existing card, start with `preview_lab_card_update`. Use the card's exact display name and provide at least one of `url` or `image`; omitted fields remain unchanged, while an explicitly empty string clears that field. The tool rejects no-op requests, preserves name/tagline/status/icon, and returns the proposed one-card diff plus current route, screenshot, and icon readiness. When the preview is publish-ready, `stage_lab_card_update_artifact` writes ignored review files: a patch, owner handoff, and source-bound manifest. Run `rehearse_staged_lab_card_update` to check the staged files and live readiness without exposing authorization. Once the owner approves that rehearsal, call `validate_staged_lab_card_update` with the exact project name immediately before applying. Its `ready` result includes a fresh review token; after reviewing the patch, handoff, and manifest, call `apply_staged_lab_card_update` with that token and `confirm: true`. Controlled apply holds an exclusive lock, revalidates the source/artifacts/readiness, writes atomically, verifies exactly one updated card, and refuses token replay or drift. Run smoke and review the Lab diff before committing.

After a controlled existing-card update, call `verify_lab_card_update_closeout` with the project name and `runSmoke: true`. It only reports `ready` when exactly one matching card exists, its route/screenshot/icon checks pass, Git is clean or limited to the expected Lab page change, `git diff --check HEAD` finds no whitespace errors, and smoke succeeds. It reports unrelated files and every blocker without changing files; resolve them before committing or pushing.

When a staged card is obsolete or has already been handled, use `discard_staged_lab_card_patch` with the same project name and `confirm: true`. It requires both generated review files to exist and never edits `app/lab/page.tsx`. For an obsolete existing-card update, use `discard_staged_lab_card_update`; it requires the exact patch, handoff, and manifest trio and likewise never edits `app/lab/page.tsx`.

For existing-card updates, start with `list_staged_lab_card_updates` to see every staged review bundle. Filter by `status` (`ready`, `stale`, `invalid`, or `incomplete`), `reason` (`source-drift`, `artifact-integrity`, `missing-patch`, `missing-handoff`, or `missing-manifest`), or `publishReadyAfterApply` (`true` for the live controlled-apply queue, `false` for readiness blockers) to create a targeted recovery queue. Filters combine with AND semantics. The inventory is read-only and deliberately omits review tokens; validate only the exact ready update immediately before controlled apply.

For a non-technical owner, use `create_staged_lab_card_update_review_report` with the same `status`, `reason`, `publishReadyAfterApply`, `limit`, and `cursor` inputs. It returns machine-readable filter and pagination metadata beside a copy-ready Markdown brief with changed fields, live readiness, patch/handoff/manifest paths, issues, and next steps. It is read-only and does not expose a controlled-apply token.

For the shortest structured weekly handoff, use `select_next_staged_lab_card_update`. It uses the same deterministic slug order as the update inventory, selects the first ready artifact, and includes a token-free rehearsal of its current route, screenshot, and icon readiness. An `empty` result means no staged existing-card update is ready; inspect the update review report rather than applying anything. A `ready` result is still review-only: review its files and validate only after owner approval.

For a copy-ready review document, use `create_next_staged_lab_card_update_packet`. It builds on that same selection and returns the current and proposed cards, a live route/screenshot/icon readiness summary, review checklist, and smoke command. Its structured `reviewFiles` list verifies the patch, handoff, manifest, Lab destination, and any local screenshot, route, or icon files; `allReviewFilesExist` provides one automation-safe summary. It is read-only and does not expose a controlled-apply token; validate the selected update only after the owner approves the reviewed files.

## Why This Exists

The long-term goal is to make the portfolio easier to update every week. Future versions can add controlled tools for creating project briefs, adding Lab cards, checking screenshots, and preparing publish summaries.
