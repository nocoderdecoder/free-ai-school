export const tools = [
  {
    name: "inspect_lab_surface",
    title: "Inspect Lab Publishing Surface",
    description:
      "Read-only compatibility check for the configured Lab card registry. Use this before publishing after portfolio navigation or page structure changes.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "inspect_portfolio_migration_options",
    title: "Inspect Portfolio Migration Options",
    description:
      "Read-only discovery of known current portfolio card registries after the legacy Lab surface has been retired. It never selects or changes a publishing target.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_portfolio_migration_brief",
    title: "Create Portfolio Migration Brief",
    description:
      "Create a read-only owner-facing Markdown brief comparing detected portfolio registries after the legacy Lab surface has been retired. It never selects a target or enables writes.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_portfolio_migration_decision_packet",
    title: "Create Portfolio Migration Decision Packet",
    description:
      "Create a read-only, owner-facing comparison of current portfolio migration candidates. It summarizes readiness, source fingerprints, and known scoped work without ranking, selecting, or modifying a target.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "verify_portfolio_migration_candidate",
    title: "Verify Portfolio Migration Candidate",
    description:
      "Read-only confirmation that an owner-reviewed migration candidate still matches its SHA-256 source fingerprint, including whether its current diagnostics are ready for migration planning. It never selects a target or enables writes.",
    inputSchema: {
      type: "object",
      properties: {
        candidateId: {
          type: "string",
          description: "Candidate ID returned by inspect_portfolio_migration_options.",
        },
        expectedFingerprint: {
          type: "string",
          pattern: "^sha256:[a-f0-9]{64}$",
          description: "Reviewed fingerprint in sha256:<64 lowercase hex characters> format.",
        },
      },
      required: ["candidateId", "expectedFingerprint"],
      additionalProperties: false,
    },
  },
  {
    name: "create_portfolio_migration_planning_packet",
    title: "Create Portfolio Migration Planning Packet",
    description:
      "Create a read-only, fingerprint-bound implementation checklist for one owner-reviewed portfolio migration candidate. It does not select a target, authorize migration, or enable writes.",
    inputSchema: {
      type: "object",
      properties: {
        candidateId: {
          type: "string",
          description: "Candidate ID returned by inspect_portfolio_migration_options.",
        },
        expectedFingerprint: {
          type: "string",
          pattern: "^sha256:[a-f0-9]{64}$",
          description: "Owner-reviewed fingerprint in sha256:<64 lowercase hex characters> format.",
        },
      },
      required: ["candidateId", "expectedFingerprint"],
      additionalProperties: false,
    },
  },
  {
    name: "list_lab_projects",
    title: "List Lab Projects",
    description: "Read the portfolio Lab page and return the projects currently shown there.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "inspect_lab_format",
    title: "Inspect Lab Format",
    description: "Explain the current Lab page format, required project fields, and publishing conventions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "validate_lab_assets",
    title: "Validate Lab Assets",
    description: "Check whether Lab project screenshot paths point to non-empty regular files in public/.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "validate_lab_routes",
    title: "Validate Lab Routes",
    description:
      "Check local Lab project routes without contacting external URLs, including missing route files and blank URLs.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_screenshot_queue",
    title: "List Screenshot Queue",
    description:
      "List Lab projects that need a screenshot, including capture targets, suggested image paths, and blockers.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_screenshot_capture_plan",
    title: "Create Screenshot Capture Plan",
    description:
      "Create an owner-friendly Markdown checklist for capturing missing Lab screenshots, grouped by ready and blocked items.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "draft_lab_project_card",
    title: "Draft Lab Project Card",
    description:
      "Create a read-only Lab card draft with a slug, suggested screenshot path, and copy-pasteable project object.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Project name as it should appear on the Lab page.",
        },
        tagline: {
          type: "string",
          description: "Short one-line project description.",
        },
        url: {
          type: "string",
          description: "Optional external URL or local route. Defaults to /tools/<slug>.",
        },
        status: {
          type: "string",
          description: "Optional Lab status. Defaults to Built.",
        },
        image: {
          type: "string",
          description: "Optional screenshot path. Defaults to /projects/<slug>.png.",
        },
        icon: {
          type: "string",
          description: "Optional Lab thumbnail component name. Defaults to <ProjectName>Icon.",
        },
      },
      required: ["name", "tagline"],
      additionalProperties: false,
    },
  },
  {
    name: "create_lab_card_patch_preview",
    title: "Create Lab Card Patch Preview",
    description:
      "Create an owner-reviewable Markdown patch preview for adding one Lab project card without editing files.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Project name as it should appear on the Lab page.",
        },
        tagline: {
          type: "string",
          description: "Short one-line project description.",
        },
        url: {
          type: "string",
          description: "Optional external URL or local route. Defaults to /tools/<slug>.",
        },
        status: {
          type: "string",
          description: "Optional Lab status. Defaults to Built.",
        },
        image: {
          type: "string",
          description: "Optional screenshot path. Defaults to /projects/<slug>.png.",
        },
        icon: {
          type: "string",
          description: "Optional Lab thumbnail component name. Defaults to <ProjectName>Icon.",
        },
      },
      required: ["name", "tagline"],
      additionalProperties: false,
    },
  },
  {
    name: "create_lab_card_patch_artifact",
    title: "Create Lab Card Patch Artifact",
    description:
      "Create a structured, read-only patch artifact with a unified diff for adding one Lab project card.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Project name as it should appear on the Lab page.",
        },
        tagline: {
          type: "string",
          description: "Short one-line project description.",
        },
        url: {
          type: "string",
          description: "Optional external URL or local route. Defaults to /tools/<slug>.",
        },
        status: {
          type: "string",
          description: "Optional Lab status. Defaults to Built.",
        },
        image: {
          type: "string",
          description: "Optional screenshot path. Defaults to /projects/<slug>.png.",
        },
        icon: {
          type: "string",
          description: "Optional Lab thumbnail component name. Defaults to <ProjectName>Icon.",
        },
      },
      required: ["name", "tagline"],
      additionalProperties: false,
    },
  },
  {
    name: "validate_lab_card_patch_artifact",
    title: "Validate Lab Card Patch Artifact",
    description:
      "Create and validate a read-only Lab card patch artifact against current Lab projects, routes, and screenshot files.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Project name as it should appear on the Lab page.",
        },
        tagline: {
          type: "string",
          description: "Short one-line project description.",
        },
        url: {
          type: "string",
          description: "Optional external URL or local route. Defaults to /tools/<slug>.",
        },
        status: {
          type: "string",
          description: "Optional Lab status. Defaults to Built.",
        },
        image: {
          type: "string",
          description: "Optional screenshot path. Defaults to /projects/<slug>.png.",
        },
        icon: {
          type: "string",
          description: "Optional Lab thumbnail component name. Defaults to <ProjectName>Icon.",
        },
      },
      required: ["name", "tagline"],
      additionalProperties: false,
    },
  },
  {
    name: "preview_lab_card_update",
    title: "Preview Lab Card Update",
    description:
      "Create a read-only, readiness-checked unified diff that changes only the URL and/or screenshot path of one existing Lab card.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact existing Lab project name.",
        },
        url: {
          type: "string",
          description: "Optional replacement external URL or local route. Empty strings are allowed.",
        },
        image: {
          type: "string",
          description: "Optional replacement screenshot path. Empty strings are allowed.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "stage_lab_card_update_artifact",
    title: "Stage Lab Card Update Artifact",
    description:
      "Write a publish-ready existing-card update preview, patch, and source-bound manifest into portfolio-publisher-mcp/generated for owner review. This does not edit the Lab page.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact existing Lab project name.",
        },
        url: {
          type: "string",
          description: "Optional replacement external URL or local route. Empty strings are allowed.",
        },
        image: {
          type: "string",
          description: "Optional replacement screenshot path. Empty strings are allowed.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "validate_staged_lab_card_update",
    title: "Validate Staged Lab Card Update",
    description:
      "Read-only validation for one staged Lab card update artifact. Checks source drift and the manifest, patch, and handoff integrity without applying the update.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact existing Lab project name used to stage the update artifact.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "rehearse_staged_lab_card_update",
    title: "Rehearse Staged Lab Card Update",
    description:
      "Run a read-only, token-free go/no-go rehearsal for one staged existing-card update, including artifact integrity and current route, screenshot, and icon readiness.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact existing Lab project name used to stage the update artifact.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "apply_staged_lab_card_update",
    title: "Apply Staged Lab Card Update",
    description:
      "Apply exactly one validated, publish-ready existing Lab card URL and/or screenshot update after explicit confirmation and a fresh source-bound review token.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact existing Lab project name used to stage and validate the update artifact.",
        },
        reviewToken: {
          type: "string",
          description: "Fresh 64-character token returned by validate_staged_lab_card_update.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true after reviewing the staged patch, handoff, and validation result.",
        },
      },
      required: ["projectName", "reviewToken", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "discard_staged_lab_card_update",
    title: "Discard Staged Lab Card Update",
    description:
      "Delete one existing-card update artifact's exact patch, handoff, and manifest after explicit confirmation. This never edits the Lab page.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact existing Lab project name used to stage the update artifact.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true only after deciding the staged update artifacts are no longer needed.",
        },
      },
      required: ["projectName", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "list_staged_lab_card_updates",
    title: "List Staged Lab Card Updates",
    description:
      "List staged existing-card update artifacts with optional status, recovery-reason, and live readiness filters. Recomputes each artifact's current validation and route, screenshot, and icon readiness without changing files or issuing review tokens.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["ready", "stale", "invalid", "incomplete"],
          description: "Optional current artifact status to return.",
        },
        reason: {
          type: "string",
          enum: ["source-drift", "artifact-integrity", "missing-patch", "missing-handoff", "missing-manifest"],
          description: "Optional machine-readable recovery reason. Combines with status using AND semantics.",
        },
        publishReadyAfterApply: {
          type: "boolean",
          description: "Optional live readiness filter. true returns only updates that are currently ready for controlled apply; false returns updates still blocked by readiness work. Combines with status and reason using AND semantics.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Optional maximum number of filtered artifacts to return. Defaults to all filtered artifacts.",
        },
        cursor: {
          type: "string",
          description: "Optional slug cursor. Results start after this slug in deterministic order.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_staged_lab_card_update_review_report",
    title: "Create Staged Lab Card Update Review Report",
    description:
      "Create an owner-friendly Markdown review brief for a filtered, optionally paginated staged existing-card update queue without changing files or issuing review tokens.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["ready", "stale", "invalid", "incomplete"],
          description: "Optional current artifact status to include.",
        },
        reason: {
          type: "string",
          enum: ["source-drift", "artifact-integrity", "missing-patch", "missing-handoff", "missing-manifest"],
          description: "Optional machine-readable recovery reason to include. Combines with status using AND semantics.",
        },
        publishReadyAfterApply: {
          type: "boolean",
          description: "Optional live readiness filter. true includes only updates currently ready for controlled apply; false includes updates needing readiness work. Combines with status and reason using AND semantics.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Optional maximum number of filtered updates to include in this report page.",
        },
        cursor: {
          type: "string",
          description: "Optional slug cursor. The report starts after this slug in deterministic order.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "select_next_staged_lab_card_update",
    title: "Select Next Staged Lab Card Update",
    description:
      "Select the first currently ready staged existing-card update and return a read-only rehearsal with owner guidance, without issuing a review token.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_next_staged_lab_card_update_packet",
    title: "Create Next Staged Lab Card Update Packet",
    description:
      "Create an owner-friendly Markdown packet for the first currently ready staged existing-card update without changing files or issuing a review token.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "verify_lab_card_update_closeout",
    title: "Verify Lab Card Update Closeout",
    description:
      "Verify that one applied existing-card URL or screenshot update, its local readiness, repository change scope, and Git diff whitespace are ready for owner closeout, with an optional run of the non-mutating smoke suite.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact name, slug, or unambiguous partial name of the updated Lab project.",
        },
        runSmoke: {
          type: "boolean",
          description: "When true, run npm run smoke before reporting closeout status. Defaults to false.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "stage_lab_card_patch_artifact",
    title: "Stage Lab Card Patch Artifact",
    description:
      "Write a validated Lab card patch handoff and .patch file into portfolio-publisher-mcp/generated for owner review.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Project name as it should appear on the Lab page.",
        },
        tagline: {
          type: "string",
          description: "Short one-line project description.",
        },
        url: {
          type: "string",
          description: "Optional external URL or local route. Defaults to /tools/<slug>.",
        },
        status: {
          type: "string",
          description: "Optional Lab status. Defaults to Built.",
        },
        image: {
          type: "string",
          description: "Optional screenshot path. Defaults to /projects/<slug>.png.",
        },
        icon: {
          type: "string",
          description: "Optional Lab thumbnail component name. Defaults to <ProjectName>Icon.",
        },
        allowNeedsPrep: {
          type: "boolean",
          description:
            "When true, stage a patch that is safe to apply but still needs route, screenshot, or icon prep before publishing.",
        },
      },
      required: ["name", "tagline"],
      additionalProperties: false,
    },
  },
  {
    name: "list_staged_lab_card_patches",
    title: "List Staged Lab Card Patches",
    description:
      "List staged Lab card patch artifacts with optional status, recovery-reason, and live publish-readiness filters, plus current route, screenshot, and icon readiness and incomplete file pairs.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["ready", "stale", "invalid", "incomplete"],
          description: "Optional staged artifact status to return.",
        },
        reason: {
          type: "string",
          enum: [
            "source-drift",
            "already-applied",
            "artifact-integrity",
            "invalid-project-name",
            "missing-handoff-title",
            "missing-patch",
            "missing-handoff",
          ],
          description: "Optional machine-readable recovery reason to return. Combines with status using AND semantics.",
        },
        publishReadyAfterApply: {
          type: "boolean",
          description:
            "Optional exact live publish-readiness filter. Combines with status and reason using AND semantics.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description:
            "Optional maximum number of filtered artifacts to return. Defaults to all filtered artifacts.",
        },
        cursor: {
          type: "string",
          description:
            "Optional slug cursor. Results start after this slug using the same deterministic ordering.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_staged_lab_card_review_report",
    title: "Create Staged Lab Card Review Report",
    description:
      "Create an owner-friendly Markdown review brief for a filtered, optionally paginated staged Lab card queue without changing files or issuing review tokens.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["ready", "stale", "invalid", "incomplete"],
          description: "Optional staged artifact status to include.",
        },
        reason: {
          type: "string",
          enum: [
            "source-drift", "already-applied", "artifact-integrity", "invalid-project-name",
            "missing-handoff-title", "missing-patch", "missing-handoff",
          ],
          description: "Optional machine-readable recovery reason to include. Combines with status using AND semantics.",
        },
        publishReadyAfterApply: {
          type: "boolean",
          description:
            "Optional exact live publish-readiness filter. Combines with status and reason using AND semantics.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Optional maximum number of filtered artifacts to include in this report page.",
        },
        cursor: {
          type: "string",
          description: "Optional slug cursor. The report starts after this slug in deterministic order.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "select_next_staged_lab_card_publish",
    title: "Select Next Staged Lab Card Publish",
    description:
      "Select the first currently publish-ready staged Lab card and return a read-only rehearsal with owner guidance, without issuing a review token.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_next_staged_lab_card_publish_packet",
    title: "Create Next Staged Lab Card Publish Packet",
    description:
      "Create an owner-friendly Markdown packet for the first currently publish-ready staged Lab card without changing files or issuing a review token.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "verify_lab_card_publish_closeout",
    title: "Verify Lab Card Publish Closeout",
    description:
      "Verify that one applied Lab card, its local readiness, repository change scope, and Git diff whitespace are ready for owner closeout, with an optional run of the non-mutating smoke suite.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Exact name, slug, or unambiguous partial name of the applied Lab project.",
        },
        runSmoke: {
          type: "boolean",
          description: "When true, run npm run smoke before reporting closeout status. Defaults to false.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "validate_staged_lab_card_patch",
    title: "Validate Staged Lab Card Patch",
    description:
      "Validate staged Lab card patch and handoff files before manual review or application.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Project name used when the Lab card patch was staged.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "rehearse_staged_lab_card_publish",
    title: "Rehearse Staged Lab Card Publish",
    description:
      "Run a read-only rehearsal for one staged Lab card using current patch, route, screenshot, and icon readiness.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Project name used when the Lab card patch was staged.",
        },
      },
      required: ["projectName"],
      additionalProperties: false,
    },
  },
  {
    name: "apply_staged_lab_card_patch",
    title: "Apply Staged Lab Card Patch",
    description:
      "Apply one publish-ready staged Lab card after explicit confirmation and source-bound review-token validation.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Project name used when the Lab card patch was staged.",
        },
        reviewToken: {
          type: "string",
          description: "Exact review token returned by validate_staged_lab_card_patch.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to authorize the single Lab page write.",
        },
      },
      required: ["projectName", "reviewToken", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "discard_staged_lab_card_patch",
    title: "Discard Staged Lab Card Patch",
    description:
      "Delete one project's staged Lab card patch and handoff after explicit confirmation, without changing portfolio source files.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Project name used when the Lab card patch was staged.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true to delete the exact staged patch and handoff pair.",
        },
      },
      required: ["projectName", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "inspect_lab_thumbnail_icons",
    title: "Inspect Lab Thumbnail Icons",
    description:
      "Inspect Lab card icon usage against Lab page imports and LabThumbnails exports.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_lab_thumbnail_icon_report",
    title: "Create Lab Thumbnail Icon Report",
    description:
      "Create an owner-friendly Markdown report for Lab thumbnail icon coverage and cleanup.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "publish_readiness_check",
    title: "Publish Readiness Check",
    description: "Check whether a project has the basics needed before it is published to the Lab.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Optional project name to check. If omitted, all Lab projects are checked.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "publish_readiness_report",
    title: "Publish Readiness Report",
    description:
      "Return a Markdown report that summarizes publish blockers and screenshot readiness (human-readable).",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Optional project name to report on. If omitted, all Lab projects are included.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_publish_handoff",
    title: "Create Publish Handoff",
    description:
      "Create a copy-pasteable Markdown handoff with readiness status, screenshot tasks, and owner next actions.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description: "Optional project name to include. If omitted, all Lab projects are included.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_project_publish_brief",
    title: "Create Project Publish Brief",
    description:
      "Create a concise one-project Markdown brief with Lab card copy, readiness blockers, files to check, and next actions.",
    inputSchema: {
      type: "object",
      properties: {
        projectName: {
          type: "string",
          description:
            "Optional project name, slug, or partial name. If omitted, the current top-priority project is used.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_lab_publish_digest",
    title: "Create Lab Publish Digest",
    description:
      "Create a short Markdown digest of the current Lab inventory, readiness totals, route coverage, screenshot coverage, and next owner action.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "audit_lab_card_copy",
    title: "Audit Lab Card Copy",
    description:
      "Review Lab project card copy and conventions, including names, taglines, statuses, image paths, route slugs, and duplicate slugs.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_lab_copy_audit_report",
    title: "Create Lab Copy Audit Report",
    description:
      "Create a Markdown report from the Lab card copy audit with owner-friendly issue, warning, and next-action sections.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "prioritize_publish_tasks",
    title: "Prioritize Publish Tasks",
    description:
      "Rank Lab projects by the next practical publishing task, with blockers, screenshot targets, and owner-facing actions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "suggest_next_lab_project",
    title: "Suggest Next Lab Project",
    description: "Suggest technically distinct future Lab projects based on what already exists.",
    inputSchema: {
      type: "object",
      properties: {
        count: {
          type: "number",
          description: "Number of ideas to return. Defaults to 5.",
        },
      },
      additionalProperties: false,
    },
  },
];
