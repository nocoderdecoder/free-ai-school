import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { inspectLabSurface, inspectPortfolioMigrationOptions, verifyPortfolioMigrationCandidate, listLabProjects, getProjectAssetStatus, readLabSource } from "../lib/labParser.mjs";
import { assertSafeLabPageWrite, assertSafeRead } from "../lib/fileSafety.mjs";
import { paths, toRepoRelative } from "../lib/paths.mjs";
import { tools as toolDefinitions } from "./definitions.mjs";

const EXPECTED_LAB_STATUSES = new Set(["Built", "Demo", "Internal", "Live", "Running"]);
const MAX_STAGED_INVENTORY_PAGE_LIMIT = 100;
const execFileAsync = promisify(execFile);

function textResult(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return {
    content: [{ type: "text", text }],
    isError: false,
  };
}

function errorResult(message) {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

function formatPortfolioMigrationBrief(options) {
  const lines = ["# Portfolio publisher migration brief", ""];

  if (options.status === "legacy-surface-ready") {
    lines.push("## Current status", "", "- The legacy Lab registry is still available; no migration decision is needed.", "");
    lines.push("## Safe next step", "", `- ${options.ownerNextStep}`, "");
    return lines.join("\n");
  }

  const legacySurface = options.legacySurface ?? {};
  lines.push("## Current status", "");
  lines.push(`- Legacy target: \`${legacySurface.targetFile ?? "app/lab/page.tsx"}\``);
  lines.push(`- Why publishing is paused: ${legacySurface.reason ?? "The legacy registry is unavailable."}`);
  if (legacySurface.redirectTarget) lines.push(`- Current redirect: \`${legacySurface.redirectTarget}\``);
  lines.push("- Write access: disabled. This brief does not select or modify a publishing target.", "");

  lines.push("## Candidates for owner review", "");
  for (const candidate of options.candidates ?? []) {
    lines.push(`### ${candidate.description ?? candidate.id}`, "");
    lines.push(`- Candidate ID: \`${candidate.id}\``);
    lines.push(`- Source: \`${candidate.targetFile}\` → \`${candidate.publicRoute}\``);
    lines.push(`- Detection: ${candidate.status}`);
    if (candidate.sourceFingerprint?.algorithm && candidate.sourceFingerprint?.digest) {
      lines.push(`- Reviewed source fingerprint: \`${candidate.sourceFingerprint.algorithm}:${candidate.sourceFingerprint.digest}\``);
    }
    lines.push(`- Expected fields: ${candidate.expectedFields?.map((field) => `\`${field}\``).join(", ") || "none"}`);
    lines.push(`- Fields observed locally: ${candidate.detectedFields?.map((field) => `\`${field}\``).join(", ") || "none"}`);
    lines.push(`- Current entries detected: ${candidate.entryCount ?? 0}`);
    const schemaCoverage = candidate.schemaCoverage;
    if (schemaCoverage) {
      lines.push(`- Schema coverage: ${schemaCoverage.complete} complete, ${schemaCoverage.incomplete} incomplete (of ${schemaCoverage.total}).`);
      if (schemaCoverage.fields?.length) {
        lines.push(`- Field coverage: ${schemaCoverage.fields.map((field) => `\`${field.field}\` ${field.present}/${schemaCoverage.total}`).join(", ")}.`);
      }
      if (schemaCoverage.incompleteEntries?.length) {
        lines.push("- Incomplete card samples:");
        for (const entry of schemaCoverage.incompleteEntries) {
          lines.push(`  - ${entry.entry}: missing ${entry.missingFields.map((field) => `\`${field}\``).join(", ")}`);
        }
      }
    }
    const legacyFieldMapping = candidate.legacyFieldMapping;
    if (legacyFieldMapping) {
      const copied = legacyFieldMapping.copiedFields.map((field) => `\`${field}\``).join(", ") || "none";
      const derived = legacyFieldMapping.derivedFields.map((field) => `\`${field}\``).join(", ") || "none";
      const newFields = legacyFieldMapping.requiredNewFields.map((field) => `\`${field}\``).join(", ") || "none";
      lines.push(`- Legacy card mapping: copy ${copied}; derive ${derived}; add ${newFields}.`);
    }
    const rendererCoverage = candidate.rendererCoverage;
    if (rendererCoverage) {
      const rendered = rendererCoverage.renderedFields.length
        ? rendererCoverage.renderedFields.map((field) => `\`${field}\``).join(", ")
        : "none";
      lines.push(`- Renderer coverage: ${rendererCoverage.rendererDetected ? `uses ${rendered}` : "renderer callback not detected"}.`);
      if (rendererCoverage.missingFields.length) {
        lines.push(`- Renderer fields still missing: ${rendererCoverage.missingFields.map((field) => `\`${field}\``).join(", ")}.`);
      }
    }
    const routeCoverage = candidate.routeCoverage;
    if (routeCoverage) {
      lines.push(`- Local route evidence: ${routeCoverage.ready} ready, ${routeCoverage.blocked} blocked, ${routeCoverage.external} external links not checked (of ${routeCoverage.total}).`);
      if (routeCoverage.samples?.length) {
        lines.push("- Route samples:");
        for (const check of routeCoverage.samples) {
          lines.push(`  - ${check.entry}: ${check.route || "no route"} — ${check.status}${check.file ? ` (\`${check.file}\`)` : ""}`);
        }
      }
    }
    const migrationReadiness = candidate.migrationReadiness;
    if (migrationReadiness) {
      lines.push(`- Migration planning: ${migrationReadiness.readyForPlanning ? "ready for planning" : "needs repair"}.`);
      if (migrationReadiness.blockers?.length) {
        lines.push("- Planning blockers:");
        for (const blocker of migrationReadiness.blockers) lines.push(`  - ${blocker}`);
      }
      if (migrationReadiness.notes?.length) {
        lines.push("- Planning notes:");
        for (const note of migrationReadiness.notes) lines.push(`  - ${note}`);
      }
    }
    const migrationEffort = candidate.migrationEffort;
    if (migrationEffort) {
      lines.push(`- Known migration work: ${migrationEffort.totalKnownTasks} task${migrationEffort.totalKnownTasks === 1 ? "" : "s"} — ${migrationEffort.requiredFieldAdditions} field addition${migrationEffort.requiredFieldAdditions === 1 ? "" : "s"}, ${migrationEffort.incompleteCards} incomplete card${migrationEffort.incompleteCards === 1 ? "" : "s"}, ${migrationEffort.blockedRoutes} blocked local route${migrationEffort.blockedRoutes === 1 ? "" : "s"}, ${migrationEffort.rendererFieldGaps} renderer field gap${migrationEffort.rendererFieldGaps === 1 ? "" : "s"}.`);
    }
    const sampleEntries = candidate.sampleEntries ?? [];
    if (sampleEntries.length > 0) {
      lines.push("- Sample cards:");
      for (const entry of sampleEntries) {
        const label = entry.name ?? entry.slug ?? "Unnamed entry";
        const detail = entry.href ?? entry.tagline ?? entry.description ?? "";
        lines.push(`  - ${label}${detail ? ` — ${detail}` : ""}`);
      }
    }
    lines.push(`- Publisher compatibility: ${candidate.compatibleWithLegacyPublisher ? "compatible" : "not compatible with the legacy publisher"}`);
    lines.push(`- Evidence: ${candidate.reason}`, "");
  }

  lines.push("## Decision required", "");
  lines.push("- Choose one registry deliberately based on the portfolio surface you want to maintain.");
  lines.push("- Re-run this brief immediately before approving a migration; the source fingerprint must match the reviewed registry.");
  lines.push("- Do not apply legacy Lab artifacts to either candidate.");
  lines.push("- After selection, migrate that target's parser, review-artifact schema, tests, and controlled-apply safeguards as one change.", "");
  lines.push("## Safe next step", "", `- ${options.ownerNextStep}`);
  return lines.join("\n");
}

function migrationDecisionSummary(candidate) {
  const effort = candidate.migrationEffort ?? {};
  const routes = candidate.routeCoverage ?? {};
  const readiness = candidate.migrationReadiness ?? {};
  const fingerprint = candidate.sourceFingerprint
    ? `${candidate.sourceFingerprint.algorithm}:${candidate.sourceFingerprint.digest}`
    : null;

  return {
    id: candidate.id,
    description: candidate.description,
    targetFile: candidate.targetFile,
    publicRoute: candidate.publicRoute,
    status: candidate.status,
    reviewedFingerprint: fingerprint,
    entryCount: candidate.entryCount ?? 0,
    planningReady: readiness.readyForPlanning === true,
    planningBlockers: readiness.blockers ?? [],
    planningNotes: readiness.notes ?? [],
    knownMigrationWork: {
      total: effort.totalKnownTasks ?? 0,
      requiredFieldAdditions: effort.requiredFieldAdditions ?? 0,
      incompleteCards: effort.incompleteCards ?? 0,
      blockedLocalRoutes: effort.blockedRoutes ?? 0,
      rendererFieldGaps: effort.rendererFieldGaps ?? 0,
    },
    localRouteCoverage: {
      ready: routes.ready ?? 0,
      blocked: routes.blocked ?? 0,
      externalUnverified: routes.external ?? 0,
    },
  };
}

function formatPortfolioMigrationDecisionPacket(options, candidates) {
  const lines = ["# Portfolio migration decision packet", "", "## Decision boundary", ""];
  lines.push("- This is a comparison for owner review. It does not rank, select, authorize, or modify a migration target.");
  lines.push("- Write access: disabled. Publishing remains disabled until one selected target receives its own parser, artifacts, tests, and controlled-apply safeguards.", "");

  lines.push("## Current candidates", "");
  if (candidates.length === 0) {
    lines.push("- No usable candidate registries are currently detected.", "");
  } else {
    lines.push("| Candidate | Source | Entries | Planning | Known work | Local routes | Reviewed fingerprint |");
    lines.push("| --- | --- | ---: | --- | ---: | --- | --- |");
    for (const candidate of candidates) {
      const routes = `${candidate.localRouteCoverage.ready} ready, ${candidate.localRouteCoverage.blocked} blocked, ${candidate.localRouteCoverage.externalUnverified} external`;
      const planning = candidate.planningReady ? "ready for planning" : "needs repair";
      const taskLabel = candidate.knownMigrationWork.total === 1 ? "task" : "tasks";
      lines.push(`| ${candidate.id} | ${candidate.targetFile} → ${candidate.publicRoute} | ${candidate.entryCount} | ${planning} | ${candidate.knownMigrationWork.total} ${taskLabel} | ${routes} | ${candidate.reviewedFingerprint ?? "unavailable"} |`);
    }
    lines.push("");
  }

  lines.push("## Owner review checklist", "");
  lines.push("1. Choose the portfolio surface you intend to maintain; do not choose solely from task counts.");
  lines.push("2. Confirm its source path, public route, and reviewed fingerprint above.");
  lines.push("3. Resolve any listed planning blockers before approving implementation.");
  lines.push("4. After explicit selection, verify the selected candidate with its exact fingerprint and request its planning packet.", "");

  lines.push("## Safe next step", "", `- ${options.ownerNextStep}`);
  return lines.join("\n");
}

async function createPortfolioMigrationDecisionPacket() {
  const options = await inspectPortfolioMigrationOptions();
  if (options.status === "legacy-surface-ready") {
    return {
      status: "legacy-surface-ready",
      writeEnabled: false,
      candidates: [],
      markdown: formatPortfolioMigrationDecisionPacket(options, []),
      ownerNextStep: options.ownerNextStep,
    };
  }

  const candidates = (options.candidates ?? []).map(migrationDecisionSummary);
  return {
    status: "owner-selection-required",
    writeEnabled: false,
    candidates,
    planningReadyCandidateIds: candidates.filter((candidate) => candidate.planningReady).map((candidate) => candidate.id),
    markdown: formatPortfolioMigrationDecisionPacket(options, candidates),
    ownerNextStep: "Review this comparison and explicitly select one candidate. Then verify that candidate's exact fingerprint and request its read-only planning packet; publishing remains disabled.",
  };
}

function formatPortfolioMigrationPlanningPacket(candidate, verification) {
  const mapping = candidate.legacyFieldMapping ?? {};
  const schema = candidate.schemaCoverage ?? {};
  const routes = candidate.routeCoverage ?? {};
  const renderer = candidate.rendererCoverage ?? {};
  const lines = ["# Portfolio migration planning packet", "", "## Candidate", ""];

  lines.push(`- Candidate ID: \`${candidate.id}\``);
  lines.push(`- Source: \`${candidate.targetFile}\` → \`${candidate.publicRoute}\``);
  lines.push(`- Reviewed source fingerprint: \`${verification.currentFingerprint}\``);
  lines.push("- Write access: disabled. This packet is an implementation-planning handoff, not target selection or publishing approval.", "");

  lines.push("## Scoped work", "");
  const newFields = mapping.requiredNewFields ?? [];
  lines.push(`- Add legacy card fields (${newFields.length}): ${newFields.length ? newFields.map((field) => `\`${field}\``).join(", ") : "none"}.`);
  lines.push(`- Complete candidate cards (${schema.incomplete ?? 0}).`);
  for (const entry of schema.incompleteEntries ?? []) {
    lines.push(`  - ${entry.entry}: add ${entry.missingFields.map((field) => `\`${field}\``).join(", ")}`);
  }
  lines.push(`- Repair local routes (${routes.blocked ?? 0}).`);
  for (const route of (routes.samples ?? []).filter((item) => item.status !== "ok" && item.status !== "external-url-not-checked")) {
    lines.push(`  - ${route.entry}: ${route.route || "no route"} — ${route.status}`);
  }
  lines.push(`- Update renderer field coverage (${(renderer.missingFields ?? []).length}): ${(renderer.missingFields ?? []).length ? renderer.missingFields.map((field) => `\`${field}\``).join(", ") : "none"}.`, "");

  lines.push("## Implementation sequence", "");
  lines.push("1. Build a target-specific parser and review-artifact schema for this registry.");
  lines.push("2. Migrate controlled-apply safeguards and tests as the same change.");
  lines.push("3. Re-run source verification immediately before any future write-enabled workflow is introduced.");
  lines.push("4. Keep the legacy Lab publisher disabled until the target-specific safeguards pass.", "");
  lines.push("## Next step", "", "- Owner approval is still required to select this target and authorize implementation. This packet does not grant that approval.");
  return lines.join("\n");
}

async function createPortfolioMigrationPlanningPacket(candidateId, expectedFingerprint) {
  const verification = await verifyPortfolioMigrationCandidate(candidateId, expectedFingerprint);
  const base = {
    writeEnabled: false,
    candidateId,
    expectedFingerprint,
    verificationStatus: verification.status,
    fingerprintMatches: verification.fingerprintMatches,
    planningReady: verification.planningReady,
  };

  if (verification.status !== "verified" || !verification.planningReady) {
    return {
      ...base,
      status: verification.status === "verified" ? "planning-blocked" : "review-required",
      planningBlockers: verification.planningBlockers ?? [],
      ownerNextStep: verification.ownerNextStep,
    };
  }

  // Inspect again only to expand the verified diagnostics into a useful packet.
  // A second fingerprint comparison makes this read-only handoff fail closed if
  // the source changes between verification and formatting.
  const options = await inspectPortfolioMigrationOptions();
  const candidate = options.candidates.find((item) => item.id === candidateId);
  const currentFingerprint = candidate?.sourceFingerprint
    ? `${candidate.sourceFingerprint.algorithm}:${candidate.sourceFingerprint.digest}`
    : null;
  if (!candidate || currentFingerprint !== verification.currentFingerprint) {
    return {
      ...base,
      status: "source-changed-during-read",
      planningBlockers: ["Candidate source changed while creating this packet."],
      ownerNextStep: "Re-run create_portfolio_migration_brief, review the new fingerprint, and then request a fresh read-only planning packet.",
    };
  }

  return {
    ...base,
    status: "ready-for-owner-approval",
    planningBlockers: [],
    candidate: {
      id: candidate.id,
      targetFile: candidate.targetFile,
      publicRoute: candidate.publicRoute,
      migrationEffort: candidate.migrationEffort,
    },
    workItems: {
      requiredNewFields: candidate.legacyFieldMapping?.requiredNewFields ?? [],
      incompleteCards: candidate.schemaCoverage?.incompleteEntries ?? [],
      blockedRouteSamples: (candidate.routeCoverage?.samples ?? []).filter((item) => item.status !== "ok" && item.status !== "external-url-not-checked"),
      rendererFieldGaps: candidate.rendererCoverage?.missingFields ?? [],
    },
    markdown: formatPortfolioMigrationPlanningPacket(candidate, verification),
    ownerNextStep: "Review this packet and explicitly select the candidate before implementing its target-specific parser, artifacts, tests, and controlled-apply safeguards. Publishing remains disabled.",
  };
}

function idea(name, angle, why) {
  return { name, angle, why };
}

function getToolDefinition(name) {
  return toolDefinitions.find((tool) => tool.name === name) ?? null;
}

function validateToolArguments(toolName, args) {
  const tool = getToolDefinition(toolName);
  if (!tool) return null;

  const schema = tool.inputSchema;
  if (!schema || schema.type !== "object") return null;

  if (args == null) {
    return schema.required?.length
      ? schema.required.map((key) => `Missing required argument: ${key}`).join("; ")
      : null;
  }
  if (typeof args !== "object" || Array.isArray(args)) {
    return `Arguments must be an object.`;
  }

  const properties = schema.properties ?? {};
  const required = schema.required ?? [];
  const allowAdditional = schema.additionalProperties !== false;

  const issues = [];
  for (const key of required) {
    if (!(key in args)) issues.push(`Missing required argument: ${key}`);
  }

  if (!allowAdditional) {
    for (const key of Object.keys(args)) {
      if (!(key in properties)) issues.push(`Unexpected argument: ${key}`);
    }
  }

  for (const [key, value] of Object.entries(args)) {
    const property = properties[key];
    const expected = property?.type;
    if (!expected) continue;
    if (expected === "string" && typeof value !== "string") issues.push(`${key} must be a string`);
    if (expected === "number" && typeof value !== "number") issues.push(`${key} must be a number`);
    if (expected === "integer" && !Number.isInteger(value)) issues.push(`${key} must be an integer`);
    if (expected === "boolean" && typeof value !== "boolean") issues.push(`${key} must be a boolean`);
    if ((expected === "number" || expected === "integer") && typeof value === "number") {
      if (typeof property.minimum === "number" && value < property.minimum) {
        issues.push(`${key} must be at least ${property.minimum}`);
      }
      if (typeof property.maximum === "number" && value > property.maximum) {
        issues.push(`${key} must be at most ${property.maximum}`);
      }
    }
    if (property.enum && !property.enum.includes(value)) {
      issues.push(`${key} must be one of: ${property.enum.join(", ")}`);
    }
    if (typeof value === "string" && property.pattern) {
      const pattern = new RegExp(property.pattern);
      if (!pattern.test(value)) issues.push(`${key} must match the required format`);
    }
  }

  if (issues.length === 0) return null;
  return issues.join("; ");
}

function slugifyProjectName(name) {
  return String(name)
    .trim()
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
}

function suggestedScreenshotPath(projectName) {
  const slug = slugifyProjectName(projectName);
  return slug ? `/projects/${slug}.png` : "/projects/<project-slug>.png";
}

function suggestedIconComponentName(projectName) {
  const words = String(projectName)
    .trim()
    .replace(/['"]/g, "")
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
  const base = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
  return base ? `${base}Icon` : "";
}

function isValidIdentifier(value) {
  return /^[A-Za-z_$][\w$]*$/.test(value);
}

function getLabIconStatus(projects, icon) {
  const name = normalizeDraftValue(icon);
  const existingIcons = new Set(projects.map((project) => project.icon).filter(Boolean));

  return {
    name: name || null,
    required: Boolean(name),
    validIdentifier: name ? isValidIdentifier(name) : false,
    availableOnLabPage: name ? existingIcons.has(name) : false,
    sourceFile: "app/components/LabThumbnails.tsx",
  };
}

function extractLabThumbnailImports(source) {
  const match = source.match(/import\s*\{([A-Za-z0-9_$,\s]+)\}\s*from\s*['"]\.\.\/components\/LabThumbnails['"]/);
  if (!match) return [];

  return match[1]
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => item.split(/\s+as\s+/i).at(-1).trim())
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));
}

function extractLabThumbnailExports(source) {
  const exports = new Set();
  const pattern = /export\s+(?:function\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)\b/g;
  let match;

  while ((match = pattern.exec(source)) !== null) {
    exports.add(match[1]);
  }

  return [...exports].sort((left, right) => left.localeCompare(right));
}

async function inspectLabThumbnailIcons(projects, labSource) {
  const thumbnailFile = path.join(paths.repoRoot, "app", "components", "LabThumbnails.tsx");
  const thumbnailSource = await fs.readFile(assertSafeRead(thumbnailFile), "utf8");
  const usedIcons = [...new Set(projects.map((project) => project.icon).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
  const importedIcons = extractLabThumbnailImports(labSource);
  const exportedIcons = extractLabThumbnailExports(thumbnailSource);
  const imported = new Set(importedIcons);
  const exported = new Set(exportedIcons);
  const used = new Set(usedIcons);
  const missingImports = usedIcons.filter((icon) => !imported.has(icon));
  const missingExports = usedIcons.filter((icon) => !exported.has(icon));
  const unusedImports = importedIcons.filter((icon) => !used.has(icon));
  const unusedExports = exportedIcons.filter((icon) => !used.has(icon));

  return {
    checkedProjects: projects.length,
    sourceFiles: {
      labPage: "app/lab/page.tsx",
      thumbnails: "app/components/LabThumbnails.tsx",
    },
    ready: missingImports.length === 0 && missingExports.length === 0,
    counts: {
      used: usedIcons.length,
      imported: importedIcons.length,
      exported: exportedIcons.length,
      missingImports: missingImports.length,
      missingExports: missingExports.length,
      unusedImports: unusedImports.length,
      unusedExports: unusedExports.length,
    },
    usedIcons,
    importedIcons,
    exportedIcons,
    missingImports,
    missingExports,
    unusedImports,
    unusedExports,
    cards: projects.map((project) => ({
      project: project.name,
      icon: project.icon || null,
      imported: project.icon ? imported.has(project.icon) : false,
      exported: project.icon ? exported.has(project.icon) : false,
      status: !project.icon
        ? "missing-icon"
        : imported.has(project.icon) && exported.has(project.icon)
          ? "ok"
          : "needs-prep",
    })),
  };
}

function formatLabThumbnailIconReport(inventory) {
  const lines = [];
  const now = new Date().toISOString();
  const needsPrep = inventory.cards.filter((card) => card.status !== "ok");

  lines.push("# Lab thumbnail icon report");
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push(`- Projects checked: ${inventory.checkedProjects}`);
  lines.push(`- Icons used by cards: ${inventory.counts.used}`);
  lines.push(`- Icons imported on Lab page: ${inventory.counts.imported}`);
  lines.push(`- Icons exported by thumbnails file: ${inventory.counts.exported}`);
  lines.push(`- Missing imports: ${inventory.counts.missingImports}`);
  lines.push(`- Missing exports: ${inventory.counts.missingExports}`);
  lines.push("");

  lines.push("## Card coverage");
  lines.push("");
  if (inventory.cards.length === 0) {
    lines.push("- No Lab project cards were found.");
  } else {
    for (const card of inventory.cards) {
      const icon = card.icon ?? "Missing";
      lines.push(`- ${card.project}: ${icon} (${card.status})`);
    }
  }
  lines.push("");

  lines.push("## Missing prep");
  lines.push("");
  if (needsPrep.length === 0 && inventory.missingImports.length === 0 && inventory.missingExports.length === 0) {
    lines.push("- Current Lab card icons are imported and exported.");
  } else {
    for (const icon of inventory.missingImports) {
      lines.push(`- Import ${icon} in ${inventory.sourceFiles.labPage}.`);
    }
    for (const icon of inventory.missingExports) {
      lines.push(`- Export ${icon} from ${inventory.sourceFiles.thumbnails}.`);
    }
    for (const card of inventory.cards.filter((item) => item.status === "missing-icon")) {
      lines.push(`- Add a Lab thumbnail icon to ${card.project}.`);
    }
  }
  lines.push("");

  lines.push("## Cleanup candidates");
  lines.push("");
  if (inventory.unusedImports.length === 0 && inventory.unusedExports.length === 0) {
    lines.push("- No unused Lab thumbnail imports or exports found.");
  } else {
    for (const icon of inventory.unusedImports) {
      lines.push(`- Imported but unused on Lab page: ${icon}`);
    }
    for (const icon of inventory.unusedExports) {
      lines.push(`- Exported but not used by a Lab card: ${icon}`);
    }
  }
  lines.push("");

  lines.push("## Owner next step");
  lines.push("");
  if (inventory.ready) {
    lines.push("- Icon coverage is ready; use patch validation for any new Lab card before publishing.");
  } else {
    lines.push("- Add the missing icon imports/exports, then regenerate this report.");
  }
  lines.push("");

  lines.push("## Verification");
  lines.push("");
  lines.push("```bash");
  lines.push("cd portfolio-publisher-mcp");
  lines.push("npm run smoke");
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

function getScreenshotCapture(project, asset) {
  const captureTarget = project.url || null;
  const captureType = captureTarget
    ? captureTarget.startsWith("http")
      ? "external-url"
      : "local-route"
    : "unavailable";
  const reason = asset.status === "missing-file"
    ? `Image path is set, but the file does not exist: ${asset.file}`
    : asset.issue
      ? asset.issue
      : "Project has no screenshot image path.";
  const suggestedImage = project.image || suggestedScreenshotPath(project.name);
  const captureReady = Boolean(captureTarget);

  return {
    project: project.name,
    reason,
    currentImage: project.image || null,
    suggestedImage,
    captureTarget,
    captureType,
    captureReady,
    blocker: captureReady ? null : "Add a project URL or local route before capturing a screenshot.",
  };
}

function getAssetReadinessBlocker(asset, image) {
  return asset.issue ?? `Screenshot file not found: ${asset.file ?? image}`;
}

async function buildScreenshotQueue(projects) {
  const assets = await Promise.all(projects.map(getProjectAssetStatus));
  return projects
    .map((project, index) => ({ project, asset: assets[index] }))
    .filter(({ asset }) => !asset.exists)
    .map(({ project, asset }) => getScreenshotCapture(project, asset));
}

function formatScreenshotCapturePlan(queue) {
  const lines = [];
  const now = new Date().toISOString();
  const ready = queue.filter((item) => item.captureReady);
  const blocked = queue.filter((item) => !item.captureReady);

  lines.push("# Lab screenshot capture plan");
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push(`- Missing screenshots: ${queue.length}`);
  lines.push(`- Ready to capture: ${ready.length}`);
  lines.push(`- Blocked: ${blocked.length}`);
  lines.push("");

  lines.push("## Ready to capture");
  lines.push("");
  if (ready.length === 0) {
    lines.push("- No screenshot captures are ready yet.");
  } else {
    for (const item of ready) {
      lines.push(`### ${item.project}`);
      lines.push("");
      lines.push(`- Target: ${item.captureTarget}`);
      lines.push(`- Target type: ${item.captureType}`);
      lines.push(`- Save as: public${item.suggestedImage}`);
      if (item.currentImage) lines.push(`- Current Lab image path: ${item.currentImage}`);
      lines.push(`- Reason: ${item.reason}`);
      lines.push("");
    }
  }
  lines.push("");

  lines.push("## Blocked captures");
  lines.push("");
  if (blocked.length === 0) {
    lines.push("- No screenshot captures are blocked.");
  } else {
    for (const item of blocked) {
      lines.push(`### ${item.project}`);
      lines.push("");
      lines.push(`- Save as: public${item.suggestedImage}`);
      lines.push(`- Blocker: ${item.blocker}`);
      lines.push(`- Reason: ${item.reason}`);
      lines.push("");
    }
  }
  lines.push("");

  lines.push("## Owner next step");
  lines.push("");
  if (ready.length > 0) {
    const first = ready[0];
    lines.push(`- Capture ${first.project} from ${first.captureTarget} and save it as public${first.suggestedImage}.`);
  } else if (blocked.length > 0) {
    lines.push("- Add project URLs or local routes for the blocked captures, then regenerate this plan.");
  } else {
    lines.push("- Screenshot coverage looks complete; run the smoke test before publishing.");
  }
  lines.push("");

  lines.push("## Verification");
  lines.push("");
  lines.push("```bash");
  lines.push("cd portfolio-publisher-mcp");
  lines.push("npm run smoke");
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

function normalizeDraftValue(value) {
  return String(value ?? "").trim();
}

function escapeProjectString(value) {
  return normalizeDraftValue(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function formatProjectObject(project) {
  const lines = [
    "  {",
    `    name: "${escapeProjectString(project.name)}",`,
    `    tagline: "${escapeProjectString(project.tagline)}",`,
    `    image: "${escapeProjectString(project.image)}",`,
    `    url: "${escapeProjectString(project.url)}",`,
    `    status: "${escapeProjectString(project.status)}",`,
  ];

  if (project.icon) {
    lines.push(`    Icon: ${project.icon},`);
  }

  lines.push("  },");
  return lines.join("\n");
}

function localRouteFile(url) {
  if (!url || url.startsWith("http")) return null;
  const route = url.replace(/^\/+/, "").replace(/\/+$/, "");
  return route ? `app/${route}/page.tsx` : null;
}

function hasInvalidLocalRouteSyntax(url) {
  return url.includes("\\") || /[?#\0]/.test(url);
}

async function getProjectRouteStatus(project) {
  if (!project.url) {
    return {
      project: project.name,
      url: "",
      type: "missing-url",
      status: "missing-url",
      exists: false,
      file: null,
    };
  }

  if (project.url.startsWith("http")) {
    return {
      project: project.name,
      url: project.url,
      type: "external-url",
      status: "external-url-not-checked",
      exists: null,
      file: null,
    };
  }

  const routeFile = localRouteFile(project.url);
  const absolute = routeFile ? path.resolve(paths.repoRoot, routeFile) : null;
  const relativeToApp = absolute ? path.relative(paths.appDir, absolute) : null;
  const escapesApp = relativeToApp === ".." || relativeToApp?.startsWith(`..${path.sep}`);

  if (!routeFile || escapesApp || hasInvalidLocalRouteSyntax(project.url)) {
    return {
      project: project.name,
      url: project.url,
      type: "local-route",
      status: "invalid-route-path",
      exists: false,
      file: null,
      issue: "Local routes must resolve to a page file inside the app directory.",
    };
  }

  try {
    await fs.access(assertSafeRead(absolute));
    return {
      project: project.name,
      url: project.url,
      type: "local-route",
      status: "ok",
      exists: true,
      file: toRepoRelative(absolute),
    };
  } catch {
    return {
      project: project.name,
      url: project.url,
      type: "local-route",
      status: "missing-route-file",
      exists: false,
      file: routeFile,
    };
  }
}

function publicImageFile(image) {
  if (!image) return null;
  return `public/${image.replace(/^\/+/, "")}`;
}

function auditProjectCardCopy(project, duplicateSlugs) {
  const slug = slugifyProjectName(project.name);
  const issues = [];
  const warnings = [];

  if (!project.name.trim()) {
    issues.push("Project name is blank.");
  }
  if (!project.tagline.trim()) {
    issues.push("Tagline is blank.");
  }
  if (!project.status.trim()) {
    issues.push("Status is blank.");
  } else if (!EXPECTED_LAB_STATUSES.has(project.status)) {
    warnings.push(`Unexpected status value: ${project.status}`);
  }
  if (duplicateSlugs.has(slug)) {
    issues.push(`Project slug is duplicated: ${slug}`);
  }

  if (project.name.trim().length > 36) {
    warnings.push("Project name is long for a compact Lab card.");
  }
  if (project.tagline.trim().length > 72) {
    warnings.push("Tagline is long for a compact Lab card.");
  }
  if (project.tagline.trim() && !/[a-z0-9]/i.test(project.tagline)) {
    warnings.push("Tagline should include descriptive words, not only symbols.");
  }
  if (project.image && !project.image.startsWith("/projects/")) {
    warnings.push("Image path should usually live under /projects/.");
  }
  if (project.image && !/\.(avif|webp|png|jpg|jpeg)$/i.test(project.image)) {
    warnings.push("Image path should end with a common web image extension.");
  }
  if (project.url?.startsWith("/tools/")) {
    const routeSlug = project.url.replace(/^\/tools\/?/, "").replace(/\/+$/, "");
    if (routeSlug && routeSlug !== slug) {
      warnings.push(`Local route slug differs from project slug: ${routeSlug}`);
    }
  }

  return {
    project: project.name,
    slug,
    status: project.status,
    issueCount: issues.length,
    warningCount: warnings.length,
    issues,
    warnings,
  };
}

function auditLabCardCopy(projects) {
  const slugCounts = countBy(projects, (project) => slugifyProjectName(project.name));
  const duplicateSlugs = new Set(
    Object.entries(slugCounts)
      .filter(([slug, count]) => slug && count > 1)
      .map(([slug]) => slug)
  );
  const cards = projects.map((project) => auditProjectCardCopy(project, duplicateSlugs));

  return {
    checked: cards.length,
    cardsWithIssues: cards.filter((card) => card.issueCount > 0).length,
    cardsWithWarnings: cards.filter((card) => card.warningCount > 0).length,
    duplicateSlugs: [...duplicateSlugs],
    statusesSeen: Object.keys(countBy(projects, (project) => project.status)).sort(),
    cards,
  };
}

function formatLabCopyAuditReport(audit) {
  const lines = [];
  const now = new Date().toISOString();
  const issueCards = audit.cards.filter((card) => card.issueCount > 0);
  const warningCards = audit.cards.filter((card) => card.warningCount > 0);

  lines.push("# Lab card copy audit report");
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push(`- Cards checked: ${audit.checked}`);
  lines.push(`- Cards with issues: ${audit.cardsWithIssues}`);
  lines.push(`- Cards with warnings: ${audit.cardsWithWarnings}`);
  lines.push(`- Statuses seen: ${audit.statusesSeen.length ? audit.statusesSeen.join(", ") : "None"}`);
  lines.push(`- Duplicate slugs: ${audit.duplicateSlugs.length ? audit.duplicateSlugs.join(", ") : "None"}`);
  lines.push("");

  lines.push("## Issues");
  lines.push("");
  if (issueCards.length === 0) {
    lines.push("- No blocking copy issues found.");
  } else {
    for (const card of issueCards) {
      lines.push(`### ${card.project || "Untitled project"}`);
      lines.push("");
      for (const issue of card.issues) lines.push(`- ${issue}`);
      lines.push("");
    }
  }
  lines.push("");

  lines.push("## Warnings");
  lines.push("");
  if (warningCards.length === 0) {
    lines.push("- No copy convention warnings found.");
  } else {
    for (const card of warningCards) {
      lines.push(`### ${card.project || "Untitled project"}`);
      lines.push("");
      lines.push(`- Slug: ${card.slug || "Missing"}`);
      if (card.status) lines.push(`- Status: ${card.status}`);
      for (const warning of card.warnings) lines.push(`- ${warning}`);
      lines.push("");
    }
  }

  lines.push("## Owner next step");
  lines.push("");
  if (issueCards.length > 0) {
    lines.push("- Fix the listed blocking copy issues before publishing the Lab update.");
  } else if (warningCards.length > 0) {
    lines.push("- Review the warnings and decide whether the Lab card conventions should be updated.");
  } else {
    lines.push("- Copy conventions look ready; continue with screenshot and route readiness checks.");
  }
  lines.push("");

  return lines.join("\n");
}

function draftLabProjectCard(projects, args) {
  const name = normalizeDraftValue(args.name);
  const tagline = normalizeDraftValue(args.tagline);
  const slug = slugifyProjectName(name);
  const status = normalizeDraftValue(args.status) || "Built";
  const image = normalizeDraftValue(args.image) || suggestedScreenshotPath(name);
  const url = normalizeDraftValue(args.url) || (slug ? `/tools/${slug}` : "");
  const icon = normalizeDraftValue(args.icon) || suggestedIconComponentName(name);
  const warnings = [];
  const existingIcons = new Set(projects.map((project) => project.icon).filter(Boolean));

  if (!name) warnings.push("Project name is blank.");
  if (!tagline) warnings.push("Tagline is blank.");
  if (!slug) warnings.push("Could not derive a slug from the project name.");
  if (!icon) warnings.push("No Lab thumbnail icon component could be derived.");
  if (icon && !isValidIdentifier(icon)) warnings.push(`Icon must be a valid TypeScript identifier before applying: ${icon}`);
  if (icon && !existingIcons.has(icon)) {
    warnings.push(`Add and import the Lab thumbnail icon before publishing: ${icon}`);
  }
  if (projects.some((project) => project.name.toLowerCase() === name.toLowerCase())) {
    warnings.push("A Lab project with this name already exists.");
  }
  if (!image.startsWith("/projects/")) {
    warnings.push("Screenshot path should usually live under /projects/.");
  }
  if (url.startsWith("/tools/")) {
    warnings.push(`Create the local route before publishing: app${url}/page.tsx`);
  }

  const project = { name, tagline, image, url, status, icon };

  return {
    slug,
    suggestedScreenshot: image,
    suggestedRoute: url.startsWith("/tools/") ? `app${url}/page.tsx` : null,
    suggestedIcon: icon || null,
    project,
    labCardSnippet: formatProjectObject(project),
    warnings,
  };
}

function formatLabCardPatchPreview(draft) {
  const lines = [];
  const now = new Date().toISOString();
  const imageFile = publicImageFile(draft.project.image);

  lines.push(`# Lab card patch preview: ${draft.project.name}`);
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push("");

  lines.push("## Status");
  lines.push("");
  lines.push("- Preview only: no files were changed.");
  lines.push("- Target file: app/lab/page.tsx");
  lines.push("- Insert location: add this object inside the `projects` array.");
  lines.push("");

  lines.push("## Lab card object");
  lines.push("");
  lines.push("```ts");
  lines.push(draft.labCardSnippet);
  lines.push("```");
  lines.push("");

  lines.push("## Files to prepare");
  lines.push("");
  if (draft.suggestedRoute) lines.push(`- Route: ${draft.suggestedRoute}`);
  if (imageFile) lines.push(`- Screenshot: ${imageFile}`);
  if (draft.suggestedIcon) lines.push(`- Icon component: app/components/LabThumbnails.tsx export ${draft.suggestedIcon}`);
  if (!draft.suggestedRoute && !imageFile && !draft.suggestedIcon) {
    lines.push("- No route, screenshot path, or icon component could be derived from the provided card fields.");
  }
  lines.push("");

  lines.push("## Warnings");
  lines.push("");
  if (draft.warnings.length > 0) {
    for (const warning of draft.warnings) lines.push(`- ${warning}`);
  } else {
    lines.push("- No draft warnings found.");
  }
  lines.push("");

  lines.push("## Owner next step");
  lines.push("");
  lines.push("- Review the card copy, create any listed route/screenshot files, then paste the object into `app/lab/page.tsx`.");
  lines.push("");

  lines.push("## Verification");
  lines.push("");
  lines.push("```bash");
  lines.push("cd portfolio-publisher-mcp");
  lines.push("npm run smoke");
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

function findProjectsArrayLine(source) {
  const lines = source.split("\n");
  const index = lines.findIndex((line) => line.includes("const projects = ["));
  return index === -1 ? null : index + 1;
}

function formatLabCardPatchArtifact(draft, source) {
  const targetFile = "app/lab/page.tsx";
  const routeFile = draft.suggestedRoute;
  const imageFile = publicImageFile(draft.project.image);
  const iconName = draft.suggestedIcon;
  const insertedLines = draft.labCardSnippet.split("\n").map((line) => `+${line}`);
  const projectsArrayLine = findProjectsArrayLine(source);
  const hunkHeader = projectsArrayLine
    ? `@@ -${projectsArrayLine},1 +${projectsArrayLine},${insertedLines.length + 1} @@`
    : "@@";

  return {
    generatedAt: new Date().toISOString(),
    previewOnly: true,
    targetFile,
    insertionHint: "Insert this object as a new item inside the `projects` array.",
    labCard: draft.project,
    labCardSnippet: draft.labCardSnippet,
    unifiedDiff: [
      `--- a/${targetFile}`,
      `+++ b/${targetFile}`,
      hunkHeader,
      " const projects = [",
      ...insertedLines,
    ].join("\n"),
    filesToPrepare: [
      ...(routeFile ? [{ type: "route", file: routeFile }] : []),
      ...(imageFile ? [{ type: "screenshot", file: imageFile }] : []),
      ...(iconName ? [{ type: "icon", file: "app/components/LabThumbnails.tsx", symbol: iconName }] : []),
    ],
    warnings: draft.warnings,
    ownerNextStep:
      "Review the generated diff, create any listed route/screenshot files, then apply the Lab card change.",
    verificationCommand: "cd portfolio-publisher-mcp && npm run smoke",
  };
}

async function validateLabCardPatchArtifact(projects, draft, source) {
  const artifact = formatLabCardPatchArtifact(draft, source);
  const card = draft.project;
  const slug = draft.slug;
  const existingNames = new Set(projects.map((project) => project.name.trim().toLowerCase()));
  const existingSlugs = new Set(projects.map((project) => slugifyProjectName(project.name)).filter(Boolean));
  const icon = getLabIconStatus(projects, card.icon);
  const blockingIssues = [];
  const readinessBlockers = [];
  const warnings = [...draft.warnings];
  const projectsArrayLine = findProjectsArrayLine(source);

  if (!card.name.trim()) blockingIssues.push("Project name is blank.");
  if (!card.tagline.trim()) blockingIssues.push("Tagline is blank.");
  if (!slug) blockingIssues.push("Could not derive a slug from the project name.");
  if (slug && existingSlugs.has(slug)) blockingIssues.push(`A Lab project with this slug already exists: ${slug}`);
  if (card.name && existingNames.has(card.name.trim().toLowerCase())) {
    blockingIssues.push(`A Lab project with this name already exists: ${card.name}`);
  }
  if (!projectsArrayLine) blockingIssues.push("Could not locate the Lab projects array insertion point.");
  if (!icon.required) {
    blockingIssues.push("Missing Lab thumbnail icon component.");
  } else if (!icon.validIdentifier) {
    blockingIssues.push(`Icon must be a valid TypeScript identifier: ${icon.name}`);
  } else if (!icon.availableOnLabPage) {
    readinessBlockers.push(
      `Lab thumbnail icon is not currently imported on the Lab page: ${icon.name}`
    );
  }

  if (!EXPECTED_LAB_STATUSES.has(card.status)) {
    warnings.push(`Unexpected status value: ${card.status}`);
  }
  if (card.name.trim().length > 36) {
    warnings.push("Project name is long for a compact Lab card.");
  }
  if (card.tagline.trim().length > 72) {
    warnings.push("Tagline is long for a compact Lab card.");
  }

  const [asset, route] = await Promise.all([
    getProjectAssetStatus(card),
    getProjectRouteStatus(card),
  ]);

  if (!card.url) {
    readinessBlockers.push("Missing URL or route.");
  } else if (route.status === "invalid-route-path") {
    readinessBlockers.push(route.issue);
  } else if (route.status === "missing-route-file") {
    readinessBlockers.push(`Local route file not found: ${route.file}`);
  }
  if (!card.image) {
    readinessBlockers.push("Missing screenshot image path.");
  } else if (asset.status === "invalid-image-path") {
    readinessBlockers.push(getAssetReadinessBlocker(asset, card.image));
  } else if (!asset.exists) {
    readinessBlockers.push(getAssetReadinessBlocker(asset, card.image));
  }

  const uniqueWarnings = [...new Set(warnings)];
  const applyStatus = blockingIssues.length > 0
    ? "blocked"
    : readinessBlockers.length > 0
      ? "needs-prep"
      : uniqueWarnings.length > 0
        ? "ready-with-warnings"
        : "ready";

  return {
    generatedAt: new Date().toISOString(),
    previewOnly: true,
    applyStatus,
    readyToApply: blockingIssues.length === 0,
    publishReadyAfterApply: blockingIssues.length === 0 && readinessBlockers.length === 0,
    targetFile: artifact.targetFile,
    insertionLine: projectsArrayLine,
    labCard: artifact.labCard,
    slug,
    blockingIssues,
    readinessBlockers,
    warnings: uniqueWarnings,
    filesToPrepare: artifact.filesToPrepare,
    icon,
    route,
    asset,
    unifiedDiff: artifact.unifiedDiff,
    ownerNextStep: blockingIssues.length > 0
      ? "Fix the blocking issues before applying this Lab card patch."
      : readinessBlockers.length > 0
        ? "Create the listed route/screenshot/icon files, then apply the generated Lab card patch."
        : "Review the generated diff, then apply the Lab card patch.",
    verificationCommand: artifact.verificationCommand,
  };
}

async function previewLabCardUpdate(projects, args, source) {
  const projectName = normalizeDraftValue(args.projectName);
  const exactMatches = projects.filter((project) => project.name === projectName);
  const requestedFields = ["url", "image"].filter((field) => Object.hasOwn(args, field));
  const base = {
    generatedAt: new Date().toISOString(),
    previewOnly: true,
    sourceFilesChanged: false,
    targetFile: "app/lab/page.tsx",
    projectName,
    allowedFields: ["url", "image"],
    requestedFields,
  };

  if (exactMatches.length !== 1) {
    return {
      ...base,
      status: exactMatches.length === 0 ? "not-found" : "ambiguous",
      readyToStage: false,
      issues: [exactMatches.length === 0
        ? `No exact Lab project match was found: ${projectName || "(blank)"}`
        : `Expected one exact Lab project match, found ${exactMatches.length}.`],
    };
  }
  if (requestedFields.length === 0) {
    return { ...base, status: "invalid-request", readyToStage: false, issues: ["Provide url and/or image to update."] };
  }

  const currentCard = exactMatches[0];
  const proposedCard = {
    ...currentCard,
    ...(Object.hasOwn(args, "url") ? { url: normalizeDraftValue(args.url) } : {}),
    ...(Object.hasOwn(args, "image") ? { image: normalizeDraftValue(args.image) } : {}),
  };
  const changedFields = requestedFields.filter((field) => proposedCard[field] !== currentCard[field]);
  if (changedFields.length === 0) {
    return {
      ...base,
      status: "no-change",
      readyToStage: false,
      currentCard,
      proposedCard,
      changedFields,
      issues: ["The requested URL and screenshot values already match the Lab card."],
    };
  }

  const currentBlock = formatProjectObject(currentCard);
  const proposedBlock = formatProjectObject(proposedCard);
  const blockStart = source.indexOf(currentBlock);
  if (blockStart === -1 || source.indexOf(currentBlock, blockStart + 1) !== -1) {
    return {
      ...base,
      status: "source-mismatch",
      readyToStage: false,
      currentCard,
      proposedCard,
      changedFields,
      issues: ["The exact current Lab card block could not be located uniquely in the source."],
    };
  }

  const lineNumber = source.slice(0, blockStart).split("\n").length;
  const currentLines = currentBlock.split("\n");
  const proposedLines = proposedBlock.split("\n");
  const liveReadiness = await inspectStagedLabCardReadiness(
    projects.filter((project) => project !== currentCard),
    proposedCard,
    source,
  );
  return {
    ...base,
    status: liveReadiness.publishReadyAfterApply ? "ready" : "needs-prep",
    readyToStage: true,
    publishReadyAfterApply: liveReadiness.publishReadyAfterApply,
    currentCard,
    proposedCard,
    changedFields,
    readiness: liveReadiness.readiness,
    readinessBlockers: liveReadiness.readinessBlockers,
    unifiedDiff: [
      "--- a/app/lab/page.tsx",
      "+++ b/app/lab/page.tsx",
      `@@ -${lineNumber},${currentLines.length} +${lineNumber},${proposedLines.length} @@`,
      ...currentLines.map((line) => `-${line}`),
      ...proposedLines.map((line) => `+${line}`),
    ].join("\n"),
    ownerNextStep: liveReadiness.publishReadyAfterApply
      ? "Review this exact one-card diff before a future staged update workflow writes any artifact."
      : "Complete the listed route or screenshot prep, then regenerate this preview before staging.",
  };
}

function formatStagedLabCardUpdateMarkdown(preview, files, sourceChecksum) {
  const lines = [];
  lines.push(`# Staged Lab card update: ${preview.projectName}`);
  lines.push("");
  lines.push(`Generated: ${preview.generatedAt}`);
  lines.push("");
  lines.push("## Scope");
  lines.push("");
  lines.push(`- Target file: ${preview.targetFile}`);
  lines.push(`- Changed fields: ${preview.changedFields.join(", ")}`);
  lines.push(`- Source SHA-256: ${sourceChecksum}`);
  lines.push("- This artifact is review-only until it is freshly validated and explicitly confirmed for controlled apply.");
  lines.push("");
  lines.push("## Current card");
  lines.push("");
  lines.push("```ts");
  lines.push(formatProjectObject(preview.currentCard));
  lines.push("```");
  lines.push("");
  lines.push("## Proposed card");
  lines.push("");
  lines.push("```ts");
  lines.push(formatProjectObject(preview.proposedCard));
  lines.push("```");
  lines.push("");
  lines.push("## Review files");
  lines.push("");
  lines.push(`- Patch: ${files.patchFile}`);
  lines.push(`- Manifest: ${files.manifestFile}`);
  lines.push("");
  lines.push("## Owner next step");
  lines.push("");
  lines.push("- Review the one-card patch and manifest. Regenerate this artifact if app/lab/page.tsx changes before future update validation is added.");
  lines.push("");
  lines.push("## Verification");
  lines.push("");
  lines.push("```bash");
  lines.push("cd portfolio-publisher-mcp");
  lines.push("npm run smoke");
  lines.push("```");
  lines.push("");
  return lines.join("\n");
}

async function stageLabCardUpdateArtifact(projects, args, source) {
  const preview = await previewLabCardUpdate(projects, args, source);
  if (preview.status !== "ready") {
    return {
      staged: false,
      status: preview.status,
      sourceFilesChanged: false,
      applyAvailable: false,
      projectName: preview.projectName,
      changedFields: preview.changedFields ?? [],
      issues: preview.issues ?? preview.readinessBlockers ?? [],
      ownerNextStep: preview.status === "needs-prep"
        ? "Complete the listed route or screenshot prep, then stage a fresh update artifact."
        : "Resolve the preview issues, then stage a fresh update artifact.",
    };
  }

  const slug = slugifyProjectName(preview.projectName);
  const generatedDir = path.join(paths.projectDir, "generated");
  const baseName = `${slug}-lab-card-update`;
  const patchPath = path.join(generatedDir, `${baseName}.patch`);
  const markdownPath = path.join(generatedDir, `${baseName}.md`);
  const manifestPath = path.join(generatedDir, `${baseName}.json`);
  const files = {
    patchFile: toRepoRelative(patchPath),
    handoffFile: toRepoRelative(markdownPath),
    manifestFile: toRepoRelative(manifestPath),
  };
  const sourceChecksum = sha256(source);
  const patchContent = `${preview.unifiedDiff}\n`;
  const handoffContent = formatStagedLabCardUpdateMarkdown(preview, files, sourceChecksum);
  const manifest = {
    version: 1,
    kind: "lab-card-update-review",
    generatedAt: preview.generatedAt,
    targetFile: preview.targetFile,
    projectName: preview.projectName,
    changedFields: preview.changedFields,
    currentCard: preview.currentCard,
    proposedCard: preview.proposedCard,
    files,
    checksums: {
      sourceSha256: sourceChecksum,
      patchSha256: sha256(patchContent),
      handoffSha256: sha256(handoffContent),
    },
    applyAvailable: false,
  };

  await fs.mkdir(generatedDir, { recursive: true });
  await Promise.all([
    fs.writeFile(patchPath, patchContent, "utf8"),
    fs.writeFile(markdownPath, handoffContent, "utf8"),
    fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
  ]);

  return {
    staged: true,
    status: "ready",
    sourceFilesChanged: false,
    targetFile: preview.targetFile,
    projectName: preview.projectName,
    changedFields: preview.changedFields,
    filesWritten: [files.patchFile, files.handoffFile, files.manifestFile],
    ...files,
    checksums: manifest.checksums,
    applyAvailable: false,
    ownerNextStep: "Review the patch, handoff, and source-bound manifest. Validate immediately before controlled apply to receive a fresh review token.",
  };
}

function sameJsonValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function validateStagedLabCardUpdate(projects, args, source) {
  const projectName = normalizeDraftValue(args.projectName);
  const slug = slugifyProjectName(projectName);
  const generatedDir = path.join(paths.projectDir, "generated");
  const baseName = `${slug}-lab-card-update`;
  const files = {
    patchFile: toRepoRelative(path.join(generatedDir, `${baseName}.patch`)),
    handoffFile: toRepoRelative(path.join(generatedDir, `${baseName}.md`)),
    manifestFile: toRepoRelative(path.join(generatedDir, `${baseName}.json`)),
  };
  const base = {
    generatedAt: new Date().toISOString(),
    sourceFilesChanged: false,
    applyAvailable: true,
    projectName,
    ...files,
  };
  if (!slug) {
    return {
      ...base,
      status: "missing",
      valid: false,
      integrity: "missing-artifact",
      issues: ["A project name is required to locate a staged update artifact."],
      ownerNextStep: "Provide the exact project name used to stage the update artifact.",
    };
  }

  let manifestContent;
  let patchContent;
  let handoffContent;
  try {
    [manifestContent, patchContent, handoffContent] = await Promise.all([
      fs.readFile(assertSafeRead(path.join(paths.repoRoot, files.manifestFile)), "utf8"),
      fs.readFile(assertSafeRead(path.join(paths.repoRoot, files.patchFile)), "utf8"),
      fs.readFile(assertSafeRead(path.join(paths.repoRoot, files.handoffFile)), "utf8"),
    ]);
  } catch {
    return {
      ...base,
      status: "missing",
      valid: false,
      integrity: "missing-artifact",
      issues: ["The staged update manifest, patch, and handoff must all exist."],
      ownerNextStep: "Stage a fresh publish-ready update artifact, then validate it again.",
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestContent);
  } catch {
    return {
      ...base,
      status: "invalid",
      valid: false,
      integrity: "artifact-integrity",
      issues: ["The staged update manifest is not valid JSON."],
      ownerNextStep: "Regenerate the staged update artifact before reviewing it.",
    };
  }

  const integrityIssues = [];
  if (manifest?.version !== 1 || manifest?.kind !== "lab-card-update-review") {
    integrityIssues.push("The manifest does not describe a supported Lab card update artifact.");
  }
  if (manifest?.projectName !== projectName) integrityIssues.push("The manifest project name does not match the requested project.");
  if (!sameJsonValue(manifest?.files, files)) integrityIssues.push("The manifest review file paths do not match the expected update artifact paths.");
  if (sha256(patchContent) !== manifest?.checksums?.patchSha256) integrityIssues.push("The staged update patch checksum does not match the manifest.");
  if (sha256(handoffContent) !== manifest?.checksums?.handoffSha256) integrityIssues.push("The staged update handoff checksum does not match the manifest.");
  if (manifest?.checksums?.sourceSha256 !== sha256(source)) {
    return {
      ...base,
      status: "stale",
      valid: false,
      integrity: "source-drift",
      changedFields: manifest?.changedFields ?? [],
      issues: integrityIssues,
      ownerNextStep: "The Lab page changed after this update was staged. Regenerate the preview and staged update artifact before any future apply workflow.",
    };
  }

  const preview = await previewLabCardUpdate(projects, {
    projectName,
    url: manifest?.proposedCard?.url,
    image: manifest?.proposedCard?.image,
  }, source);
  const expectedPreview = { ...preview, generatedAt: manifest?.generatedAt };
  const expectedPatch = preview.unifiedDiff ? `${preview.unifiedDiff}\n` : null;
  const expectedHandoff = expectedPatch
    ? formatStagedLabCardUpdateMarkdown(expectedPreview, files, manifest.checksums.sourceSha256)
    : null;
  if (preview.status !== "ready") integrityIssues.push("The staged update no longer recreates a publish-ready exact card preview.");
  if (!sameJsonValue(manifest?.currentCard, preview.currentCard)) integrityIssues.push("The manifest current card does not match the current Lab card.");
  if (!sameJsonValue(manifest?.proposedCard, preview.proposedCard)) integrityIssues.push("The manifest proposed card does not match the update preview.");
  if (!sameJsonValue(manifest?.changedFields, preview.changedFields)) integrityIssues.push("The manifest changed fields do not match the update preview.");
  if (patchContent !== expectedPatch) integrityIssues.push("The staged update patch does not match the exact one-card preview.");
  if (handoffContent !== expectedHandoff) integrityIssues.push("The staged update handoff does not match the manifest and preview.");

  return {
    ...base,
    status: integrityIssues.length === 0 ? "ready" : "invalid",
    valid: integrityIssues.length === 0,
    integrity: integrityIssues.length === 0 ? "verified" : "artifact-integrity",
    changedFields: manifest?.changedFields ?? [],
    currentCard: manifest?.currentCard ?? null,
    proposedCard: manifest?.proposedCard ?? null,
    checksums: manifest?.checksums ?? null,
    issues: integrityIssues,
    reviewToken: integrityIssues.length === 0
      ? sha256(`${manifestContent}\0${patchContent}\0${handoffContent}\0${source}`)
      : null,
    ownerNextStep: integrityIssues.length === 0
      ? "Review the staged update files, then use this fresh review token with explicit confirmation for controlled apply."
      : "Regenerate the staged update artifact before reviewing it further.",
  };
}

async function rehearseStagedLabCardUpdate(projects, args, source) {
  const validation = await validateStagedLabCardUpdate(projects, args, source);
  const { reviewToken: _reviewToken, ...safeValidation } = validation;
  const base = {
    generatedAt: new Date().toISOString(),
    rehearsalOnly: true,
    sourceFilesChanged: false,
    applyAvailable: false,
    projectName: validation.projectName,
    targetFile: "app/lab/page.tsx",
  };

  if (!validation.valid || validation.status !== "ready") {
    return {
      ...base,
      status: validation.status,
      readyToApply: false,
      validation: safeValidation,
      issues: validation.issues,
      ownerNextStep: validation.status === "stale"
        ? "Regenerate the update artifact from the current Lab source, then rehearse it again."
        : "Resolve the staged update issues, then rehearse it again before requesting validation.",
    };
  }

  const matchingCurrentCards = projects.filter((project) => project.name === validation.projectName);
  const liveReadiness = await inspectStagedLabCardReadiness(
    projects.filter((project) => project.name !== validation.projectName),
    validation.proposedCard,
    source,
  );
  const exactCardReady = matchingCurrentCards.length === 1;
  const readyToApply = exactCardReady && liveReadiness.publishReadyAfterApply;
  const issues = [
    ...(exactCardReady ? [] : [`Expected one current Lab card named ${validation.projectName}, found ${matchingCurrentCards.length}.`]),
    ...liveReadiness.readinessBlockers,
  ];

  return {
    ...base,
    status: readyToApply ? "ready" : "needs-prep",
    readyToApply,
    validation: safeValidation,
    changedFields: validation.changedFields,
    currentCard: validation.currentCard,
    proposedCard: validation.proposedCard,
    readiness: liveReadiness.readiness,
    readinessBlockers: liveReadiness.readinessBlockers,
    reviewFiles: [validation.patchFile, validation.handoffFile, validation.manifestFile],
    issues,
    ownerNextStep: readyToApply
      ? "Review the listed staged files, then validate immediately before controlled apply to obtain a fresh review token."
      : "Complete the listed readiness work or regenerate the artifact, then rehearse again.",
    verificationCommand: "cd portfolio-publisher-mcp && npm run smoke",
  };
}

async function applyStagedLabCardUpdate(projects, args, source) {
  if (args.confirm !== true) return { applied: false, status: "confirmation-required", issues: ["Set confirm to true only after reviewing the staged update files."] };
  if (!/^[a-f0-9]{64}$/.test(args.reviewToken)) return { applied: false, status: "invalid-token", issues: ["reviewToken must be the 64-character token from staged update validation."] };

  const validation = await validateStagedLabCardUpdate(projects, args, source);
  if (!validation.valid || validation.status !== "ready") return { applied: false, status: validation.status, issues: validation.issues, integrity: validation.integrity };
  if (validation.reviewToken !== args.reviewToken) return { applied: false, status: "token-mismatch", issues: ["The review token does not match the current staged update and Lab source."] };

  const target = assertSafeLabPageWrite(paths.labPage);
  const lockPath = `${target}.portfolio-publisher-update.lock`;
  const tempPath = `${target}.portfolio-publisher-update-${process.pid}.tmp`;
  let lockHandle;
  let latestSource;
  let originalStat;
  let sourceReplaced = false;
  try {
    try {
      lockHandle = await fs.open(lockPath, "wx");
    } catch (error) {
      if (error.code === "EEXIST") return { applied: false, status: "apply-locked", issues: ["Another controlled Lab card update apply is in progress; retry after it finishes."] };
      throw error;
    }
    latestSource = await readLabSource();
    const latestProjects = await listLabProjects();
    const lockedValidation = await validateStagedLabCardUpdate(latestProjects, args, latestSource);
    if (!lockedValidation.valid || lockedValidation.status !== "ready") return { applied: false, status: lockedValidation.status, issues: lockedValidation.issues, integrity: lockedValidation.integrity };
    if (lockedValidation.reviewToken !== args.reviewToken) return { applied: false, status: "stale", issues: ["The Lab source or staged update changed after review; validate again."] };

    const currentBlock = formatProjectObject(lockedValidation.currentCard);
    const proposedBlock = formatProjectObject(lockedValidation.proposedCard);
    const blockStart = latestSource.indexOf(currentBlock);
    if (blockStart === -1 || latestSource.indexOf(currentBlock, blockStart + 1) !== -1) return { applied: false, status: "stale", issues: ["The exact current Lab card changed after review; validate again."] };
    const liveReadiness = await inspectStagedLabCardReadiness(latestProjects.filter((project) => project.name !== lockedValidation.currentCard.name), lockedValidation.proposedCard, latestSource);
    if (!liveReadiness.publishReadyAfterApply) return { applied: false, status: "prep-required", issues: liveReadiness.readinessBlockers, readiness: liveReadiness.readiness };

    const nextSource = `${latestSource.slice(0, blockStart)}${proposedBlock}${latestSource.slice(blockStart + currentBlock.length)}`;
    originalStat = await fs.stat(target);
    await fs.writeFile(tempPath, nextSource, { encoding: "utf8", mode: originalStat.mode });
    await fs.rename(tempPath, target);
    sourceReplaced = true;
    const updatedProjects = await listLabProjects();
    const matches = updatedProjects.filter((project) => project.name === lockedValidation.projectName);
    const updated = matches.length === 1 && lockedValidation.changedFields.every((field) => matches[0][field] === lockedValidation.proposedCard[field]);
    if (!updated) {
      await fs.writeFile(target, latestSource, { encoding: "utf8", mode: originalStat.mode });
      sourceReplaced = false;
      return { applied: false, status: "verification-failed", issues: ["Post-apply verification did not find exactly one updated Lab card."] };
    }
    return { applied: true, status: "applied", projectName: lockedValidation.projectName, changedFields: lockedValidation.changedFields, targetFile: "app/lab/page.tsx", readinessVerifiedUnderLock: true, sourceSha256: sha256(nextSource), stagedArtifactsRetained: true, ownerNextStep: "Review the Lab page diff, run npm run smoke, then commit intentionally.", verificationCommand: "cd portfolio-publisher-mcp && npm run smoke" };
  } catch (error) {
    if (sourceReplaced && latestSource && originalStat) await fs.writeFile(target, latestSource, { encoding: "utf8", mode: originalStat.mode });
    return { applied: false, status: "apply-failed", issues: [error.message] };
  } finally {
    await fs.rm(tempPath, { force: true });
    if (lockHandle) {
      await lockHandle.close();
      await fs.rm(lockPath, { force: true });
    }
  }
}

async function discardStagedLabCardUpdate(args) {
  if (args.confirm !== true) {
    return {
      discarded: false,
      status: "confirmation-required",
      issues: ["Set confirm to true only after deciding the staged update artifacts are no longer needed."],
    };
  }

  const projectName = normalizeDraftValue(args.projectName);
  const slug = slugifyProjectName(projectName);
  if (!projectName || !slug) {
    return {
      discarded: false,
      status: "invalid-request",
      issues: ["Project name must contain letters or numbers."],
    };
  }

  const generatedDir = path.join(paths.projectDir, "generated");
  const baseName = `${slug}-lab-card-update`;
  const artifactPaths = [
    path.join(generatedDir, `${baseName}.patch`),
    path.join(generatedDir, `${baseName}.md`),
    path.join(generatedDir, `${baseName}.json`),
  ];
  const files = artifactPaths.map(toRepoRelative);

  try {
    await Promise.all(artifactPaths.map((artifactPath) => fs.access(assertSafeRead(artifactPath))));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {
        discarded: false,
        status: "missing",
        projectName,
        slug,
        files,
        issues: ["The staged update patch, handoff, or manifest is missing; no files were deleted."],
      };
    }
    throw error;
  }

  await Promise.all(artifactPaths.map((artifactPath) => fs.rm(artifactPath)));
  return {
    discarded: true,
    status: "discarded",
    projectName,
    slug,
    filesDeleted: files,
    sourceFilesChanged: false,
    ownerNextStep: "Stage a fresh update artifact if this Lab card still needs a URL or screenshot update.",
  };
}

async function listStagedLabCardUpdates(projects, source, filters = {}) {
  const generatedDir = path.join(paths.projectDir, "generated");
  let entries;

  try {
    entries = await fs.readdir(assertSafeRead(generatedDir), { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") entries = [];
    else throw error;
  }

  const artifacts = new Map();
  const suffixPattern = /^(.*-lab-card-update)\.(patch|md|json)$/;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = entry.name.match(suffixPattern);
    if (!match) continue;
    const record = artifacts.get(match[1]) ?? { baseName: match[1], patch: false, handoff: false, manifest: false };
    record[{ patch: "patch", md: "handoff", json: "manifest" }[match[2]]] = true;
    artifacts.set(match[1], record);
  }

  const items = [];
  for (const record of [...artifacts.values()].sort((left, right) => left.baseName.localeCompare(right.baseName))) {
    const slug = record.baseName.slice(0, -"-lab-card-update".length);
    const files = {
      patchFile: record.patch ? `portfolio-publisher-mcp/generated/${record.baseName}.patch` : null,
      handoffFile: record.handoff ? `portfolio-publisher-mcp/generated/${record.baseName}.md` : null,
      manifestFile: record.manifest ? `portfolio-publisher-mcp/generated/${record.baseName}.json` : null,
    };
    const missing = [
      !record.patch ? "missing-patch" : null,
      !record.handoff ? "missing-handoff" : null,
      !record.manifest ? "missing-manifest" : null,
    ].filter(Boolean);

    if (missing.length > 0) {
      items.push({
        slug,
        projectName: null,
        status: "incomplete",
        reason: missing[0],
        valid: false,
        publishReadyAfterApply: false,
        readiness: null,
        readinessBlockers: [],
        changedFields: [],
        ...files,
        issues: missing.map((reason) => `Missing staged update ${reason.slice("missing-".length)} file.`),
        ownerNextStep: "Discard the incomplete update artifact or stage a fresh existing-card update.",
      });
      continue;
    }

    const manifestPath = path.join(generatedDir, `${record.baseName}.json`);
    let manifest;
    try {
      manifest = JSON.parse(await fs.readFile(assertSafeRead(manifestPath), "utf8"));
    } catch {
      items.push({
        slug,
        projectName: null,
        status: "invalid",
        reason: "artifact-integrity",
        valid: false,
        publishReadyAfterApply: false,
        readiness: null,
        readinessBlockers: [],
        changedFields: [],
        ...files,
        issues: ["The staged update manifest is not valid JSON."],
        ownerNextStep: "Regenerate this staged update artifact before review.",
      });
      continue;
    }

    const projectName = normalizeDraftValue(manifest?.projectName);
    if (!projectName) {
      items.push({
        slug,
        projectName: null,
        status: "invalid",
        reason: "artifact-integrity",
        valid: false,
        publishReadyAfterApply: false,
        readiness: null,
        readinessBlockers: [],
        changedFields: [],
        ...files,
        issues: ["The staged update manifest is missing its project name."],
        ownerNextStep: "Regenerate this staged update artifact before review.",
      });
      continue;
    }

    const validation = await validateStagedLabCardUpdate(projects, { projectName }, source);
    const matchingCurrentCards = projects.filter((project) => project.name === projectName);
    const liveReadiness = validation.proposedCard
      ? await inspectStagedLabCardReadiness(
        projects.filter((project) => project.name !== projectName),
        validation.proposedCard,
        source,
      )
      : null;
    const currentCardBlockers = matchingCurrentCards.length === 1
      ? []
      : [`Expected one current Lab card named ${projectName}, found ${matchingCurrentCards.length}.`];
    const readinessBlockers = [...currentCardBlockers, ...(liveReadiness?.readinessBlockers ?? [])];
    const publishReadyAfterApply = validation.status === "ready" && readinessBlockers.length === 0;
    const { reviewToken: _reviewToken, ...safeValidation } = validation;
    items.push({
      slug,
      ...safeValidation,
      reason: validation.integrity === "verified" ? null : validation.integrity,
      publishReadyAfterApply,
      readiness: liveReadiness?.readiness ?? null,
      readinessBlockers,
      files,
      patchFile: files.patchFile,
      handoffFile: files.handoffFile,
      manifestFile: files.manifestFile,
    });
  }

  const filteredItems = items.filter((item) => (
    (!filters.status || item.status === filters.status)
      && (!filters.reason || item.reason === filters.reason)
      && (typeof filters.publishReadyAfterApply !== "boolean"
        || item.publishReadyAfterApply === filters.publishReadyAfterApply)
  ));
  const cursor = typeof filters.cursor === "string" && filters.cursor.trim() ? filters.cursor.trim() : null;
  const limit = Number.isInteger(filters.limit)
    ? Math.min(Math.max(filters.limit, 1), MAX_STAGED_INVENTORY_PAGE_LIMIT)
    : null;
  const cursorStart = cursor ? filteredItems.findIndex((item) => item.slug.localeCompare(cursor) > 0) : 0;
  const startIndex = cursorStart === -1 ? filteredItems.length : cursorStart;
  const pagedItems = limit == null ? filteredItems.slice(startIndex) : filteredItems.slice(startIndex, startIndex + limit);
  const hasMore = limit != null && startIndex + limit < filteredItems.length;

  return {
    totalChecked: items.length,
    checked: filteredItems.length,
    returned: pagedItems.length,
    complete: filteredItems.filter((item) => item.status !== "incomplete").length,
    ready: filteredItems.filter((item) => item.status === "ready").length,
    stale: filteredItems.filter((item) => item.status === "stale").length,
    invalid: filteredItems.filter((item) => item.status === "invalid").length,
    incomplete: filteredItems.filter((item) => item.status === "incomplete").length,
    publishReady: filteredItems.filter((item) => item.publishReadyAfterApply).length,
    reasonCounts: {
      "source-drift": filteredItems.filter((item) => item.reason === "source-drift").length,
      "artifact-integrity": filteredItems.filter((item) => item.reason === "artifact-integrity").length,
      "missing-patch": filteredItems.filter((item) => item.reason === "missing-patch").length,
      "missing-handoff": filteredItems.filter((item) => item.reason === "missing-handoff").length,
      "missing-manifest": filteredItems.filter((item) => item.reason === "missing-manifest").length,
    },
    filters: {
      status: filters.status ?? null,
      reason: filters.reason ?? null,
      publishReadyAfterApply: typeof filters.publishReadyAfterApply === "boolean"
        ? filters.publishReadyAfterApply
        : null,
    },
    pagination: {
      limit,
      cursor,
      nextCursor: hasMore ? pagedItems.at(-1)?.slug ?? null : null,
      hasMore,
    },
    items: pagedItems,
    ownerNextStep: filteredItems.length === 0
      ? items.length === 0
        ? "Stage an existing-card update when a Lab URL or screenshot needs review."
        : "No staged updates match these filters; change or clear the filters to inspect another recovery queue."
      : "Review ready updates first; regenerate stale or invalid artifacts and discard incomplete ones when they are no longer needed.",
  };
}

function formatStagedLabCardUpdateReviewReport(inventory) {
  const lines = ["# Staged Lab card update review report", ""];
  const activeFilters = [
    inventory.filters.status ? `status \`${inventory.filters.status}\`` : null,
    inventory.filters.reason ? `reason \`${inventory.filters.reason}\`` : null,
    typeof inventory.filters.publishReadyAfterApply === "boolean"
      ? `publish ready after apply \`${inventory.filters.publishReadyAfterApply}\``
      : null,
  ].filter(Boolean);

  lines.push(`- Queue: ${activeFilters.length > 0 ? activeFilters.join(", ") : "all staged updates"}`);
  lines.push(`- Inventory checked: ${inventory.totalChecked}`);
  lines.push(`- Matching updates: ${inventory.checked}`);
  lines.push(`- Included on this page: ${inventory.returned}`);
  lines.push(`- Ready / stale / invalid / incomplete: ${inventory.ready} / ${inventory.stale} / ${inventory.invalid} / ${inventory.incomplete}`);
  lines.push(`- Publish ready now: ${inventory.publishReady}`);
  if (inventory.pagination.cursor) lines.push(`- Page starts after: \`${inventory.pagination.cursor}\``);
  if (inventory.pagination.hasMore) lines.push(`- Next cursor: \`${inventory.pagination.nextCursor}\``);
  lines.push("");

  if (inventory.items.length === 0) {
    lines.push("## No updates on this page", "", inventory.ownerNextStep, "");
  } else {
    lines.push("## Review queue", "");
    for (const item of inventory.items) {
      lines.push(`### ${item.projectName || item.slug}`, "");
      lines.push(`- Slug: \`${item.slug}\``);
      lines.push(`- Status: **${item.status}**${item.reason ? ` (\`${item.reason}\`)` : ""}`);
      lines.push(`- Changed fields: ${item.changedFields.length > 0 ? item.changedFields.join(", ") : "Not available"}`);
      lines.push(`- Publish ready after apply: ${item.publishReadyAfterApply ? "Yes" : "No"}`);
      if (item.patchFile) lines.push(`- Patch: \`${item.patchFile}\``);
      if (item.handoffFile) lines.push(`- Handoff: \`${item.handoffFile}\``);
      if (item.manifestFile) lines.push(`- Manifest: \`${item.manifestFile}\``);
      for (const issue of item.issues ?? []) lines.push(`- Issue: ${issue}`);
      for (const blocker of item.readinessBlockers ?? []) lines.push(`- Blocker: ${blocker}`);
      lines.push(`- Next step: ${item.ownerNextStep}`, "");
    }
  }

  lines.push("## Owner next step", "", inventory.ownerNextStep);
  return lines.join("\n");
}

function formatNextStagedLabCardUpdatePacket(selection, reviewFiles = []) {
  const lines = ["# Lab card update packet", ""];
  if (selection.selectionStatus === "empty") {
    lines.push("## No ready staged update", "", selection.ownerNextStep, "");
    return lines.join("\n");
  }

  const update = selection.selected;
  lines.push(`## Selected update: ${update.projectName}`, "");
  lines.push(`- Deterministic slug: \`${update.slug}\``);
  lines.push(`- Changed fields: ${update.changedFields.join(", ")}`);
  lines.push(`- Patch: \`${update.patchFile}\``);
  lines.push(`- Handoff: \`${update.handoffFile}\``);
  lines.push(`- Manifest: \`${update.manifestFile}\``, "");
  lines.push("## Current card", "", "```ts", formatProjectObject(update.currentCard), "```", "");
  lines.push("## Proposed card", "", "```ts", formatProjectObject(update.proposedCard), "```", "");
  const readiness = selection.rehearsal?.readiness;
  lines.push("## Live readiness checked now", "");
  lines.push(`- Ready for controlled apply: ${selection.rehearsal?.readyToApply ? "Yes" : "No"}`);
  lines.push(`- Local route: ${readiness?.route?.status ?? "Not available"}`);
  lines.push(`- Screenshot: ${readiness?.asset?.status ?? "Not available"}`);
  lines.push(`- Icon imported / exported: ${readiness?.icon
    ? `${readiness.icon.imported ? "Yes" : "No"} / ${readiness.icon.exported ? "Yes" : "No"}`
    : "Not available"}`);
  for (const blocker of selection.rehearsal?.readinessBlockers ?? []) lines.push(`- Blocker: ${blocker}`);
  lines.push("");
  lines.push("## Files for review", "");
  for (const file of reviewFiles) {
    lines.push(`- [ ] ${file.label}: \`${file.file}\` — ${file.exists ? "Verified" : "Missing"}`);
  }
  lines.push("");
  lines.push("## Owner checklist", "");
  lines.push("- Review the patch, handoff, and manifest above.");
  lines.push("- Confirm the URL and screenshot change are intended.");
  lines.push("- Immediately validate this exact update to obtain a fresh review token.");
  lines.push("- Only then use controlled apply with explicit confirmation.", "");
  lines.push("## Verification", "", "```bash", "cd portfolio-publisher-mcp", "npm run smoke", "```", "");
  lines.push("## Owner next step", "", selection.ownerNextStep, "");
  return lines.join("\n");
}

async function selectNextStagedLabCardUpdate(projects, source) {
  const inventory = await listStagedLabCardUpdates(projects, source, { status: "ready" });
  const candidates = await Promise.all(inventory.items.map(async (item) => ({
    item,
    rehearsal: await rehearseStagedLabCardUpdate(projects, { projectName: item.projectName }, source),
  })));
  const selectedCandidate = candidates.find(({ rehearsal }) => rehearsal.readyToApply === true) ?? null;
  const selected = selectedCandidate?.item ?? null;
  const rehearsal = selectedCandidate?.rehearsal ?? null;
  const readyQueued = candidates.filter(({ rehearsal: candidateRehearsal }) => candidateRehearsal.readyToApply === true).length;

  if (!selected?.projectName) {
    return {
      generatedAt: new Date().toISOString(),
      selectionStatus: "empty",
      sourceFilesChanged: false,
      totalChecked: inventory.totalChecked,
      reviewReadyQueued: inventory.checked,
      readyQueued,
      selected: null,
      rehearsal: null,
      reviewTokenIssued: false,
      ownerNextStep: inventory.totalChecked === 0
        ? "Stage a publish-ready existing-card update before selecting one for owner review."
        : "No staged existing-card update currently passes its live rehearsal; inspect the update review report and resolve its readiness blockers or discard obsolete artifacts.",
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    selectionStatus: "ready",
    sourceFilesChanged: false,
    totalChecked: inventory.totalChecked,
    reviewReadyQueued: inventory.checked,
    readyQueued,
    selected,
    rehearsal,
    reviewTokenIssued: false,
    ownerNextStep: "Review the selected update files and rehearsal, then validate it immediately before controlled apply to receive a fresh review token.",
  };
}

async function createNextStagedLabCardUpdatePacket(projects, source) {
  const selection = await selectNextStagedLabCardUpdate(projects, source);
  const rehearsal = selection.rehearsal;
  const reviewFiles = selection.selected && rehearsal
    ? [
        { type: "patch", label: "Staged patch", file: selection.selected.patchFile },
        { type: "handoff", label: "Staged handoff", file: selection.selected.handoffFile },
        { type: "manifest", label: "Staged manifest", file: selection.selected.manifestFile },
        { type: "lab-page", label: "Lab card destination", file: "app/lab/page.tsx" },
        rehearsal.readiness?.route?.file
          ? { type: "route", label: "Project route", file: rehearsal.readiness.route.file }
          : null,
        rehearsal.readiness?.asset?.file
          ? { type: "screenshot", label: "Screenshot asset", file: rehearsal.readiness.asset.file }
          : null,
        { type: "icon-definition", label: "Icon definition", file: "app/components/LabThumbnails.tsx" },
      ].filter(Boolean)
    : [];
  const checkedReviewFiles = await Promise.all(reviewFiles.map(async (file) => {
    try {
      await fs.access(assertSafeRead(path.join(paths.repoRoot, file.file)));
      return { ...file, exists: true };
    } catch {
      return { ...file, exists: false };
    }
  }));
  return {
    ...selection,
    update: selection.selected,
    reviewFiles: checkedReviewFiles,
    allReviewFilesExist: checkedReviewFiles.length > 0 && checkedReviewFiles.every((file) => file.exists),
    format: "markdown",
    markdown: formatNextStagedLabCardUpdatePacket(selection, checkedReviewFiles),
  };
}

function formatStagedLabCardPatchMarkdown(validation, patchFile) {
  const lines = [];

  lines.push(`# Staged Lab card patch: ${validation.labCard.name}`);
  lines.push("");
  lines.push(`Generated: ${validation.generatedAt}`);
  lines.push("");

  lines.push("## Status");
  lines.push("");
  lines.push(`- Apply status: ${validation.applyStatus}`);
  lines.push(`- Ready to apply: ${validation.readyToApply ? "Yes" : "No"}`);
  lines.push(`- Publish ready after apply: ${validation.publishReadyAfterApply ? "Yes" : "No"}`);
  lines.push(`- Target file: ${validation.targetFile}`);
  lines.push(`- Patch file: ${patchFile}`);
  lines.push("");

  lines.push("## Lab card object");
  lines.push("");
  lines.push("```ts");
  lines.push(formatProjectObject(validation.labCard));
  lines.push("```");
  lines.push("");

  lines.push("## Blockers");
  lines.push("");
  if (validation.blockingIssues.length === 0) {
    lines.push("- No blocking apply issues found.");
  } else {
    for (const issue of validation.blockingIssues) lines.push(`- ${issue}`);
  }
  lines.push("");

  lines.push("## Prep before publish");
  lines.push("");
  if (validation.readinessBlockers.length === 0) {
    lines.push("- No route, screenshot, or icon prep blockers found.");
  } else {
    for (const blocker of validation.readinessBlockers) lines.push(`- ${blocker}`);
  }
  lines.push("");

  lines.push("## Files to prepare");
  lines.push("");
  if (validation.filesToPrepare.length === 0) {
    lines.push("- No companion files were identified.");
  } else {
    for (const file of validation.filesToPrepare) {
      const symbol = file.symbol ? ` (${file.symbol})` : "";
      lines.push(`- ${file.type}: ${file.file}${symbol}`);
    }
  }
  lines.push("");

  lines.push("## Warnings");
  lines.push("");
  if (validation.warnings.length === 0) {
    lines.push("- No warnings found.");
  } else {
    for (const warning of validation.warnings) lines.push(`- ${warning}`);
  }
  lines.push("");

  lines.push("## Owner next step");
  lines.push("");
  lines.push(`- ${validation.ownerNextStep}`);
  lines.push("- Review the `.patch` file before applying it to `app/lab/page.tsx`.");
  lines.push("");

  lines.push("## Verification");
  lines.push("");
  lines.push("```bash");
  lines.push(validation.verificationCommand);
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

async function stageLabCardPatchArtifact(projects, args, source) {
  const draft = draftLabProjectCard(projects, args);
  const validation = await validateLabCardPatchArtifact(projects, draft, source);
  const allowNeedsPrep = args.allowNeedsPrep === true;

  if (!validation.readyToApply) {
    return {
      staged: false,
      applyStatus: validation.applyStatus,
      readyToApply: false,
      publishReadyAfterApply: false,
      blockingIssues: validation.blockingIssues,
      readinessBlockers: validation.readinessBlockers,
      ownerNextStep: "Fix the blocking issues before staging this Lab card patch.",
    };
  }

  if (!validation.publishReadyAfterApply && !allowNeedsPrep) {
    return {
      staged: false,
      applyStatus: validation.applyStatus,
      readyToApply: validation.readyToApply,
      publishReadyAfterApply: false,
      blockingIssues: validation.blockingIssues,
      readinessBlockers: validation.readinessBlockers,
      requiredOptIn: "Set allowNeedsPrep to true to stage a safe apply patch before route/screenshot/icon prep is complete.",
      ownerNextStep: "Create the listed route/screenshot/icon files, or opt in to stage a review artifact before prep is complete.",
    };
  }

  const slug = validation.slug || slugifyProjectName(validation.labCard.name) || "lab-card";
  const generatedDir = path.join(paths.projectDir, "generated");
  const baseName = `${slug}-lab-card`;
  const patchPath = path.join(generatedDir, `${baseName}.patch`);
  const markdownPath = path.join(generatedDir, `${baseName}.md`);
  const patchFile = toRepoRelative(patchPath);
  const markdownFile = toRepoRelative(markdownPath);

  await fs.mkdir(generatedDir, { recursive: true });
  await Promise.all([
    fs.writeFile(patchPath, `${validation.unifiedDiff}\n`, "utf8"),
    fs.writeFile(markdownPath, formatStagedLabCardPatchMarkdown(validation, patchFile), "utf8"),
  ]);

  return {
    staged: true,
    applyStatus: validation.applyStatus,
    readyToApply: validation.readyToApply,
    publishReadyAfterApply: validation.publishReadyAfterApply,
    targetFile: validation.targetFile,
    patchFile,
    handoffFile: markdownFile,
    filesWritten: [patchFile, markdownFile],
    readinessBlockers: validation.readinessBlockers,
    warnings: validation.warnings,
    ownerNextStep:
      validation.publishReadyAfterApply
        ? "Review the staged handoff and patch file before applying the Lab card change."
        : "Complete the listed prep items, then review the staged handoff and patch file before applying.",
    verificationCommand: validation.verificationCommand,
  };
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function validateStagedLabCardPatch(projects, projectName, source) {
  const normalizedName = normalizeDraftValue(projectName);
  const slug = slugifyProjectName(normalizedName);

  if (!normalizedName || !slug) {
    return {
      status: "invalid-request",
      staleReason: null,
      invalidReason: "invalid-project-name",
      reviewReady: false,
      issues: ["Project name must contain letters or numbers."],
    };
  }

  const baseName = `${slug}-lab-card`;
  const generatedDir = path.join(paths.projectDir, "generated");
  const patchPath = path.join(generatedDir, `${baseName}.patch`);
  const handoffPath = path.join(generatedDir, `${baseName}.md`);
  const patchFile = toRepoRelative(patchPath);
  const handoffFile = toRepoRelative(handoffPath);
  let patchContent;
  let handoffContent;

  try {
    [patchContent, handoffContent] = await Promise.all([
      fs.readFile(assertSafeRead(patchPath), "utf8"),
      fs.readFile(assertSafeRead(handoffPath), "utf8"),
    ]);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {
        status: "missing",
        staleReason: null,
        invalidReason: null,
        reviewReady: false,
        projectName: normalizedName,
        slug,
        patchFile,
        handoffFile,
        issues: ["The staged patch or handoff file is missing. Stage the Lab card patch again."],
      };
    }
    throw error;
  }

  const issues = [];
  const warnings = [];
  const targetFile = "app/lab/page.tsx";
  const patchLines = patchContent.split("\n");
  const fileHeaders = patchLines.filter((line) => line.startsWith("--- ") || line.startsWith("+++ "));
  const hunks = [...patchContent.matchAll(/^@@ -(\d+),1 \+(\d+),(\d+) @@$/gm)];
  const hunk = hunks.length === 1 ? hunks[0] : null;
  const insertionLine = hunk ? Number(hunk[1]) : null;
  const sourceLine = insertionLine ? source.split("\n")[insertionLine - 1] : null;
  const alreadyListed = projects.some((project) => slugifyProjectName(project.name) === slug);
  const handoffCardMatch = handoffContent.match(/## Lab card object\s+```ts\n([\s\S]*?)\n```/);
  const handoffCard = handoffCardMatch?.[1] ?? null;
  const expectedPatch = handoffCard && insertionLine
    ? [
        `--- a/${targetFile}`,
        `+++ b/${targetFile}`,
        `@@ -${insertionLine},1 +${insertionLine},${handoffCard.split("\n").length + 1} @@`,
        " const projects = [",
        ...handoffCard.split("\n").map((line) => `+${line}`),
        "",
      ].join("\n")
    : null;

  if (fileHeaders.length !== 2 || fileHeaders[0] !== `--- a/${targetFile}` || fileHeaders[1] !== `+++ b/${targetFile}`) {
    issues.push("Patch must target only app/lab/page.tsx.");
  }
  if (hunks.length !== 1) {
    issues.push("Patch must contain exactly one projects-array hunk.");
  } else if (!sourceLine?.includes("const projects = [")) {
    issues.push("Patch insertion context no longer matches the current Lab page.");
  }
  if (!patchContent.includes(" const projects = [")) {
    issues.push("Patch is missing the Lab projects-array context line.");
  }
  if (!patchContent.includes(`+    name: "${escapeProjectString(normalizedName)}",`)) {
    issues.push("Patch project name does not match the requested staged project.");
  }
  if (!handoffContent.includes(`# Staged Lab card patch: ${normalizedName}`)) {
    issues.push("Handoff title does not match the requested staged project.");
  }
  if (!handoffContent.includes(`Patch file: ${patchFile}`)) {
    issues.push("Handoff does not reference the expected staged patch file.");
  }
  if (!handoffCard) {
    issues.push("Handoff is missing the staged Lab card object.");
  } else if (expectedPatch !== patchContent) {
    issues.push("Patch content does not exactly match the single Lab card object in the handoff.");
  }
  if (alreadyListed) {
    warnings.push("A Lab card with this project slug is already present; the staged patch may already be applied.");
  }

  const sourceDriftOnly = issues.length > 0
    && issues.every((issue) => issue.includes("no longer matches"));
  const stale = sourceDriftOnly || (issues.length === 0 && alreadyListed);
  const status = stale ? "stale" : issues.length > 0 ? "invalid" : "ready";
  const staleReason = status === "stale"
    ? sourceDriftOnly ? "source-drift" : "already-applied"
    : null;
  const invalidReason = status === "invalid" ? "artifact-integrity" : null;

  return {
    status,
    staleReason,
    invalidReason,
    reviewReady: status === "ready",
    projectName: normalizedName,
    slug,
    targetFile,
    patchFile,
    handoffFile,
    insertionLine,
    issues,
    warnings,
    checksums: {
      patchSha256: sha256(patchContent),
      handoffSha256: sha256(handoffContent),
    },
    reviewToken: sha256(`${patchContent}\0${source}`),
    ownerNextStep: status === "ready"
      ? "Review the staged handoff and patch contents before applying the patch manually."
      : status === "stale"
        ? "Confirm whether the Lab card was already applied; otherwise stage a fresh patch."
        : "Stage a fresh Lab card patch, then validate it again before review.",
  };
}

async function listStagedLabCardPatches(projects, source, filters = {}) {
  const generatedDir = path.join(paths.projectDir, "generated");
  let entries;

  try {
    entries = await fs.readdir(assertSafeRead(generatedDir), { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") entries = [];
    else throw error;
  }

  const artifacts = new Map();
  const suffixPattern = /^(.*-lab-card)\.(patch|md)$/;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = entry.name.match(suffixPattern);
    if (!match) continue;
    const record = artifacts.get(match[1]) ?? { baseName: match[1], patch: false, handoff: false };
    record[match[2] === "md" ? "handoff" : "patch"] = true;
    artifacts.set(match[1], record);
  }

  const items = [];
  for (const record of [...artifacts.values()].sort((left, right) => left.baseName.localeCompare(right.baseName))) {
    const slug = record.baseName.slice(0, -"-lab-card".length);
    const patchFile = `portfolio-publisher-mcp/generated/${record.baseName}.patch`;
    const handoffFile = `portfolio-publisher-mcp/generated/${record.baseName}.md`;

    if (!record.patch || !record.handoff) {
      items.push({
        slug,
        projectName: null,
        status: "incomplete",
        staleReason: null,
        invalidReason: null,
        incompleteReason: record.patch ? "missing-handoff" : "missing-patch",
        reviewReady: false,
        publishReadyAfterApply: false,
        patchFile: record.patch ? patchFile : null,
        handoffFile: record.handoff ? handoffFile : null,
        issues: [`Missing staged ${record.patch ? "Markdown handoff" : ".patch file"}.`],
        ownerNextStep: "Discard the incomplete artifact or stage this Lab card patch again.",
      });
      continue;
    }

    const handoffContent = await fs.readFile(assertSafeRead(path.join(generatedDir, `${record.baseName}.md`)), "utf8");
    const projectName = handoffContent.match(/^# Staged Lab card patch: (.+)$/m)?.[1]?.trim() ?? "";
    if (!projectName) {
      items.push({
        slug,
        projectName: null,
        status: "invalid",
        staleReason: null,
        invalidReason: "missing-handoff-title",
        incompleteReason: null,
        reviewReady: false,
        publishReadyAfterApply: false,
        patchFile,
        handoffFile,
        issues: ["Handoff is missing the staged project title."],
        ownerNextStep: "Stage a fresh Lab card patch before review.",
      });
      continue;
    }

    const validation = await validateStagedLabCardPatch(projects, projectName, source);
    const handoffPublishReadyAfterApply = /- Publish ready after apply: Yes\s*$/m.test(handoffContent);
    const labCard = validation.reviewReady ? parseStagedLabCard(handoffContent) : null;
    const liveReadiness = labCard?.name && labCard.tagline
      ? await inspectStagedLabCardReadiness(projects, labCard, source)
      : null;
    const publishReadyAfterApply = validation.reviewReady && liveReadiness?.publishReadyAfterApply === true;
    const readinessBlockers = liveReadiness?.readinessBlockers ?? [];
    items.push({
      slug,
      projectName,
      status: validation.status,
      staleReason: validation.staleReason,
      invalidReason: validation.invalidReason,
      incompleteReason: null,
      reviewReady: validation.reviewReady,
      publishReadyAfterApply,
      handoffPublishReadyAfterApply,
      readiness: liveReadiness?.readiness ?? null,
      readinessBlockers,
      patchFile,
      handoffFile,
      issues: validation.issues,
      warnings: validation.warnings,
      ownerNextStep: publishReadyAfterApply && validation.reviewReady
        ? "Review this currently publish-ready handoff and patch before controlled apply."
        : validation.reviewReady && readinessBlockers.length > 0
          ? "Complete the listed live readiness blockers, then review and validate this staged patch before controlled apply."
          : validation.ownerNextStep,
    });
  }

  const filteredItems = items.filter((item) => {
    const reason = item.staleReason ?? item.invalidReason ?? item.incompleteReason;
    return (!filters.status || item.status === filters.status)
      && (!filters.reason || reason === filters.reason)
      && (typeof filters.publishReadyAfterApply !== "boolean"
        || item.publishReadyAfterApply === filters.publishReadyAfterApply);
  });
  const cursor = typeof filters.cursor === "string" && filters.cursor.trim()
    ? filters.cursor.trim()
    : null;
  const limit = Number.isInteger(filters.limit)
    ? Math.min(Math.max(filters.limit, 1), MAX_STAGED_INVENTORY_PAGE_LIMIT)
    : null;
  const cursorStart = cursor
    ? filteredItems.findIndex((item) => item.slug.localeCompare(cursor) > 0)
    : 0;
  const startIndex = cursorStart === -1 ? filteredItems.length : cursorStart;
  const pagedItems = limit == null
    ? filteredItems.slice(startIndex)
    : filteredItems.slice(startIndex, startIndex + limit);
  const hasMore = limit == null ? false : startIndex + limit < filteredItems.length;

  return {
    totalChecked: items.length,
    checked: filteredItems.length,
    returned: pagedItems.length,
    complete: filteredItems.filter((item) => item.patchFile && item.handoffFile).length,
    incomplete: filteredItems.filter((item) => item.status === "incomplete").length,
    reviewReady: filteredItems.filter((item) => item.reviewReady).length,
    publishReady: filteredItems.filter((item) => item.reviewReady && item.publishReadyAfterApply).length,
    stale: filteredItems.filter((item) => item.status === "stale").length,
    invalid: filteredItems.filter((item) => item.status === "invalid").length,
    reasonCounts: {
      stale: {
        "source-drift": filteredItems.filter((item) => item.staleReason === "source-drift").length,
        "already-applied": filteredItems.filter((item) => item.staleReason === "already-applied").length,
      },
      invalid: {
        "artifact-integrity": filteredItems.filter((item) => item.invalidReason === "artifact-integrity").length,
        "invalid-project-name": filteredItems.filter((item) => item.invalidReason === "invalid-project-name").length,
        "missing-handoff-title": filteredItems.filter((item) => item.invalidReason === "missing-handoff-title").length,
      },
      incomplete: {
        "missing-patch": filteredItems.filter((item) => item.incompleteReason === "missing-patch").length,
        "missing-handoff": filteredItems.filter((item) => item.incompleteReason === "missing-handoff").length,
      },
    },
    filters: {
      status: filters.status ?? null,
      reason: filters.reason ?? null,
      publishReadyAfterApply: typeof filters.publishReadyAfterApply === "boolean"
        ? filters.publishReadyAfterApply
        : null,
    },
    pagination: {
      limit,
      cursor,
      nextCursor: hasMore ? pagedItems.at(-1)?.slug ?? null : null,
      hasMore,
    },
    items: pagedItems,
    ownerNextStep: filteredItems.length === 0
      ? items.length === 0
        ? "Stage a Lab card patch when a project is ready for owner review."
        : "No staged artifacts match these filters; change or clear the filters to inspect another recovery queue."
      : pagedItems.length === 0
        ? "No staged artifacts appear after this cursor; clear or move the cursor to inspect the filtered queue."
      : "Review currently publish-ready items first; complete live readiness blockers, restage stale or invalid items, and discard incomplete artifacts.",
  };
}

function formatStagedLabCardReviewReport(inventory) {
  const lines = ["# Staged Lab card review report", ""];
  const activeFilters = [
    inventory.filters.status ? `status \`${inventory.filters.status}\`` : null,
    inventory.filters.reason ? `reason \`${inventory.filters.reason}\`` : null,
    typeof inventory.filters.publishReadyAfterApply === "boolean"
      ? `publish ready after apply \`${inventory.filters.publishReadyAfterApply}\``
      : null,
  ].filter(Boolean);

  lines.push(`- Queue: ${activeFilters.length > 0 ? activeFilters.join(", ") : "all staged artifacts"}`);
  lines.push(`- Inventory checked: ${inventory.totalChecked}`);
  lines.push(`- Matching artifacts: ${inventory.checked}`);
  lines.push(`- Included on this page: ${inventory.returned}`);
  lines.push(`- Review ready: ${inventory.reviewReady}`);
  lines.push(`- Publish ready now: ${inventory.publishReady}`);
  lines.push(`- Stale / invalid / incomplete: ${inventory.stale} / ${inventory.invalid} / ${inventory.incomplete}`);
  if (inventory.pagination.cursor) lines.push(`- Page starts after: \`${inventory.pagination.cursor}\``);
  if (inventory.pagination.hasMore) lines.push(`- Next cursor: \`${inventory.pagination.nextCursor}\``);
  lines.push("");

  if (inventory.items.length === 0) {
    lines.push("## No artifacts on this page", "", inventory.ownerNextStep, "");
  } else {
    lines.push("## Review queue", "");
    for (const item of inventory.items) {
      const reason = item.staleReason ?? item.invalidReason ?? item.incompleteReason;
      lines.push(`### ${item.projectName || item.slug}`, "");
      lines.push(`- Slug: \`${item.slug}\``);
      lines.push(`- Status: **${item.status}**${reason ? ` (\`${reason}\`)` : ""}`);
      lines.push(`- Review ready: ${item.reviewReady ? "Yes" : "No"}`);
      lines.push(`- Publish ready after apply: ${item.publishReadyAfterApply ? "Yes" : "No"}`);
      if (item.patchFile) lines.push(`- Patch: \`${item.patchFile}\``);
      if (item.handoffFile) lines.push(`- Handoff: \`${item.handoffFile}\``);
      for (const blocker of item.readinessBlockers ?? []) lines.push(`- Blocker: ${blocker}`);
      for (const issue of item.issues ?? []) lines.push(`- Issue: ${issue}`);
      lines.push(`- Next step: ${item.ownerNextStep}`, "");
    }
  }

  lines.push("## Owner next step", "", inventory.ownerNextStep);
  return lines.join("\n");
}

function formatNextStagedLabCardPublishPacket(selection, reviewFiles = []) {
  const lines = ["# Lab card publish packet", ""];
  lines.push(`- Status: **${selection.selectionStatus}**`);
  lines.push(`- Staged artifacts checked: ${selection.totalChecked}`);
  lines.push(`- Publish-ready queue: ${selection.publishReadyQueued}`, "");

  if (!selection.selected || !selection.rehearsal) {
    lines.push(
      "## No card selected",
      "",
      "No staged Lab card currently passes staged validation plus live route, screenshot, and icon readiness.",
      "",
      "## Owner next step",
      "",
      selection.ownerNextStep,
    );
    return lines.join("\n");
  }

  const { selected, rehearsal } = selection;
  const card = rehearsal.labCard ?? {};

  lines.push("## Selected card", "");
  lines.push(`- Project: **${selected.projectName}**`);
  lines.push(`- Slug: \`${selected.slug}\``);
  lines.push(`- Tagline: ${card.tagline || "Not available"}`);
  lines.push(`- Status: ${card.status || "Not available"}`);
  lines.push(`- URL: \`${card.url || "Not available"}\``);
  lines.push(`- Screenshot: \`${card.image || "Not available"}\``);
  lines.push(`- Icon: \`${card.icon || "Not available"}\``, "");

  lines.push("## Current readiness", "");
  lines.push(`- Rehearsal: **${rehearsal.rehearsalStatus}**`);
  lines.push(`- Route: ${rehearsal.readiness?.route?.status ?? "Not available"}`);
  lines.push(`- Screenshot: ${rehearsal.readiness?.asset?.exists ? "Ready" : "Missing"}`);
  lines.push(`- Icon imported on Lab page: ${rehearsal.readiness?.icon?.imported ? "Yes" : "No"}`);
  lines.push(`- Icon exported from thumbnails: ${rehearsal.readiness?.icon?.exported ? "Yes" : "No"}`, "");

  lines.push("## Files for review", "");
  for (const file of reviewFiles) {
    lines.push(`- [ ] ${file.label}: \`${file.file}\` — ${file.exists ? "Verified" : "Missing"}`);
  }
  lines.push("");

  lines.push("## Owner approval checklist", "");
  lines.push("- [ ] The project name, tagline, status, URL, screenshot, and icon are correct.");
  lines.push("- [ ] The patch adds exactly one intended Lab card and no unrelated changes.");
  lines.push("- [ ] The route, screenshot, and icon checks above match the files reviewed.");
  lines.push("- [ ] I approve moving from read-only review to controlled apply.", "");

  lines.push("## Apply sequence", "");
  lines.push(`1. Call \`validate_staged_lab_card_patch\` with project name \`${selected.projectName}\` to request fresh apply authorization.`);
  lines.push("2. Review the returned checksums against the staged patch and handoff.");
  lines.push(`3. Call \`apply_staged_lab_card_patch\` for \`${selected.projectName}\` with that fresh authorization and \`confirm: true\`.`);
  lines.push("4. Stop if validation, readiness, or controlled apply reports any blocker.", "");

  lines.push("## Verification", "");
  lines.push("```bash", rehearsal.verificationCommand, "```");
  lines.push("Review `git status --short --branch` and the Lab page diff before committing.", "");
  lines.push("## Owner next step", "", selection.ownerNextStep);
  return lines.join("\n");
}

async function selectNextStagedLabCardPublish(projects, source) {
  const inventory = await listStagedLabCardPatches(projects, source, {
    status: "ready",
    publishReadyAfterApply: true,
    limit: 1,
  });
  const selected = inventory.items[0] ?? null;

  if (!selected?.projectName) {
    return {
      generatedAt: new Date().toISOString(),
      selectionStatus: "empty",
      sourceFilesChanged: false,
      totalChecked: inventory.totalChecked,
      publishReadyQueued: inventory.checked,
      selected: null,
      rehearsal: null,
      reviewTokenIssued: false,
      ownerNextStep:
        "No currently publish-ready staged card is available. Inspect the staged inventory and complete readiness or recovery work first.",
    };
  }

  const rehearsal = await rehearseStagedLabCardPublish(projects, selected.projectName, source);
  return {
    generatedAt: new Date().toISOString(),
    selectionStatus: "ready",
    sourceFilesChanged: false,
    totalChecked: inventory.totalChecked,
    publishReadyQueued: inventory.checked,
    selected,
    rehearsal,
    reviewTokenIssued: false,
    ownerNextStep:
      "Review the selected handoff and patch, then follow the rehearsal sequence to validate and controlled-apply it.",
  };
}

async function createNextStagedLabCardPublishPacket(projects, source) {
  const selection = await selectNextStagedLabCardPublish(projects, source);
  const rehearsal = selection.rehearsal;
  const reviewFiles = selection.selected && rehearsal
    ? [
        { type: "patch", label: "Staged patch", file: selection.selected.patchFile },
        { type: "handoff", label: "Staged handoff", file: selection.selected.handoffFile },
        { type: "lab-page", label: "Lab card destination", file: "app/lab/page.tsx" },
        rehearsal.readiness?.route?.file
          ? { type: "route", label: "Project route", file: rehearsal.readiness.route.file }
          : null,
        rehearsal.readiness?.asset?.file
          ? { type: "screenshot", label: "Screenshot asset", file: rehearsal.readiness.asset.file }
          : null,
        { type: "icon-definition", label: "Icon definition", file: "app/components/LabThumbnails.tsx" },
      ].filter(Boolean)
    : [];

  const checkedReviewFiles = await Promise.all(reviewFiles.map(async (file) => {
    try {
      await fs.access(path.join(paths.repoRoot, file.file));
      return { ...file, exists: true };
    } catch {
      return { ...file, exists: false };
    }
  }));

  return {
    format: "markdown",
    selectionStatus: selection.selectionStatus,
    sourceFilesChanged: false,
    totalChecked: selection.totalChecked,
    publishReadyQueued: selection.publishReadyQueued,
    selected: selection.selected,
    reviewFiles: checkedReviewFiles,
    allReviewFilesExist: checkedReviewFiles.length > 0 && checkedReviewFiles.every((file) => file.exists),
    markdown: formatNextStagedLabCardPublishPacket(selection, checkedReviewFiles),
    reviewTokenIssued: false,
    ownerNextStep: selection.ownerNextStep,
  };
}

async function runCloseoutCommand(command, args, options = {}) {
  try {
    const { stdout = "", stderr = "" } = await execFileAsync(command, args, {
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
      timeout: 120_000,
      ...options,
    });
    return { ran: true, passed: true, exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    return {
      ran: true,
      passed: false,
      exitCode: Number.isInteger(error.code) ? error.code : null,
      stdout: String(error.stdout ?? "").trim(),
      stderr: String(error.stderr ?? error.message ?? "").trim(),
    };
  }
}

function formatLabCardPublishCloseout(result) {
  const operation = result.closeoutKind === "update" ? "update" : "publish";
  const lines = [`# Lab card ${operation} closeout`, ""];
  lines.push(`- Status: **${result.closeoutStatus}**`);
  lines.push(`- Project: ${result.project?.name ? `**${result.project.name}**` : "Not found"}`);
  lines.push(`- Card count: ${result.cardCount}`);
  lines.push(`- Local readiness: ${result.localReadinessReady ? "Ready" : "Blocked"}`);
  lines.push(`- Repository scope: ${result.repository.acceptableChangeScope ? "Expected" : "Needs review"}`);
  lines.push(`- Diff whitespace: ${result.repository.whitespace.checked ? (result.repository.whitespace.passed ? "Passed" : "Failed") : "Not checked"}`);
  lines.push(`- Smoke: ${result.smoke.ran ? (result.smoke.passed ? "Passed" : "Failed") : "Not run"}`, "");
  if (result.blockers.length > 0) {
    lines.push("## Blockers", "");
    for (const blocker of result.blockers) lines.push(`- ${blocker}`);
    lines.push("");
  }
  const diagnostics = [
    !result.repository.whitespace.passed && result.repository.whitespace.output
      ? { label: "Git diff --check", output: result.repository.whitespace.output }
      : null,
    result.smoke.ran && !result.smoke.passed
      ? { label: "Smoke verification", output: result.smoke.stderr || result.smoke.stdout || "The smoke command failed without diagnostic output." }
      : null,
  ].filter(Boolean);
  if (diagnostics.length > 0) {
    lines.push("## Diagnostics", "");
    for (const diagnostic of diagnostics) {
      const output = diagnostic.output.length > 4_000
        ? `${diagnostic.output.slice(0, 4_000)}\n…diagnostic output truncated`
        : diagnostic.output;
      lines.push(`### ${diagnostic.label}`, "", "```text", output, "```", "");
    }
  }
  lines.push("## Repository", "", "```text", result.repository.output || "No local changes.", "```", "");
  lines.push("## Owner next step", "", result.ownerNextStep);
  return lines.join("\n");
}

async function verifyLabCardPublishCloseout(projects, source, args, closeoutKind = "publish") {
  const requestedProjectName = normalizeProjectQuery(args.projectName);
  const match = findMatchingProjects(projects, requestedProjectName);
  const project = match.matches.length === 1 ? match.matches[0] : null;
  const cardCount = project
    ? projects.filter((item) => slugifyProjectName(item.name) === slugifyProjectName(project.name)).length
    : 0;
  const liveReadiness = project ? await inspectStagedLabCardReadiness(projects, project, source) : null;
  const git = await runCloseoutCommand(
    "git",
    ["status", "--short", "--branch", "--untracked-files=all"],
    { cwd: paths.repoRoot },
  );
  const statusLines = git.passed ? git.stdout.split("\n").filter(Boolean) : [];
  const changedFiles = statusLines
    .filter((line) => !line.startsWith("## "))
    .map((line) => line.slice(3).trim())
    .map((file) => file.includes(" -> ") ? file.split(" -> ").at(-1) : file);
  const unrelatedChanges = changedFiles.filter((file) => file !== "app/lab/page.tsx");
  const repository = {
    inspected: git.passed,
    clean: git.passed && changedFiles.length === 0,
    onlyLabPageChanged: git.passed && changedFiles.length === 1 && changedFiles[0] === "app/lab/page.tsx",
    acceptableChangeScope: git.passed && unrelatedChanges.length === 0,
    changedFiles,
    unrelatedChanges,
    output: git.passed ? git.stdout : git.stderr,
    whitespace: {
      checked: false,
      passed: false,
      output: "",
    },
  };
  if (git.passed) {
    const whitespace = await runCloseoutCommand(
      "git",
      ["diff", "--check", "HEAD", "--no-ext-diff"],
      { cwd: paths.repoRoot },
    );
    repository.whitespace = {
      checked: true,
      passed: whitespace.passed,
      output: whitespace.passed ? whitespace.stdout : whitespace.stderr || whitespace.stdout,
    };
  }
  const smoke = args.runSmoke === true
    ? await runCloseoutCommand("npm", ["run", "smoke"], { cwd: path.join(paths.repoRoot, "portfolio-publisher-mcp") })
    : {
        ran: false,
        passed: false,
        exitCode: null,
        stdout: "",
        stderr: "",
        command: "cd portfolio-publisher-mcp && npm run smoke",
      };
  const blockers = [];
  if (!project) blockers.push(match.issue ?? "Project is not listed on the Lab page.");
  if (project && cardCount !== 1) blockers.push(`Expected exactly one Lab card, found ${cardCount}.`);
  for (const blocker of liveReadiness?.readinessBlockers ?? []) blockers.push(blocker);
  if (!repository.inspected) blockers.push("Git status could not be inspected.");
  else if (!repository.acceptableChangeScope) blockers.push(`Unrelated repository changes: ${unrelatedChanges.join(", ")}`);
  if (repository.whitespace.checked && !repository.whitespace.passed) {
    blockers.push("Git diff check found whitespace errors; fix them before committing or pushing.");
  }
  if (!smoke.ran) blockers.push("Smoke verification was not run; call again with runSmoke: true.");
  else if (!smoke.passed) blockers.push("The Portfolio Publisher MCP smoke suite failed.");
  const closeoutReady = Boolean(project) && cardCount === 1 && liveReadiness?.publishReadyAfterApply === true
    && repository.acceptableChangeScope && repository.whitespace.passed && smoke.passed;
  const result = {
    generatedAt: new Date().toISOString(),
    closeoutKind,
    closeoutStatus: closeoutReady ? "ready" : "needs-attention",
    sourceFilesChanged: false,
    requestedProjectName,
    project,
    cardCount,
    localReadinessReady: liveReadiness?.publishReadyAfterApply ?? false,
    readiness: liveReadiness?.readiness ?? null,
    repository,
    smoke,
    blockers,
    ownerNextStep: closeoutReady
      ? "The local closeout checks passed. Review the reported Git scope, then commit and push intentionally."
      : "Resolve every blocker, then rerun this closeout with runSmoke: true before committing or pushing.",
  };
  return { ...result, format: "markdown", markdown: formatLabCardPublishCloseout(result) };
}

async function verifyLabCardUpdateCloseout(projects, source, args) {
  return verifyLabCardPublishCloseout(projects, source, args, "update");
}

function parseStagedLabCard(handoffContent) {
  const snippet = handoffContent.match(/## Lab card object\s+```ts\n([\s\S]*?)\n```/)?.[1];
  if (!snippet) return null;

  const stringValue = (property) => {
    const match = snippet.match(new RegExp(`^\\s*${property}: ("(?:\\\\.|[^"\\\\])*")`, "m"));
    if (!match) return "";
    try {
      return JSON.parse(match[1]);
    } catch {
      return "";
    }
  };
  const icon = snippet.match(/^\s*Icon: ([A-Za-z_$][\w$]*),?$/m)?.[1] ?? "";

  return {
    name: stringValue("name"),
    tagline: stringValue("tagline"),
    image: stringValue("image"),
    url: stringValue("url"),
    status: stringValue("status"),
    icon,
  };
}

async function inspectStagedLabCardReadiness(projects, labCard, source) {
  const [readinessResult, asset] = await Promise.all([
    computeReadinessChecks([labCard], source),
    getProjectAssetStatus(labCard),
  ]);
  const readiness = readinessResult.checks[0];
  const readinessBlockers = readiness.blockers;
  return {
    publishReadyAfterApply: readinessBlockers.length === 0,
    readiness: {
      route: readiness.route,
      asset,
      icon: {
        name: readiness.icon.icon,
        imported: readiness.icon.imported,
        exported: readiness.icon.exported,
      },
    },
    readinessBlockers,
  };
}

async function rehearseStagedLabCardPublish(projects, projectName, source) {
  const validation = await validateStagedLabCardPatch(projects, projectName, source);
  const base = {
    generatedAt: new Date().toISOString(),
    previewOnly: true,
    sourceFilesChanged: false,
    projectName: validation.projectName ?? normalizeDraftValue(projectName),
    slug: validation.slug ?? slugifyProjectName(projectName),
    stagedStatus: validation.status,
    reviewReady: validation.reviewReady,
    patchFile: validation.patchFile ?? null,
    handoffFile: validation.handoffFile ?? null,
    issues: validation.issues ?? [],
    warnings: validation.warnings ?? [],
  };

  if (!validation.reviewReady) {
    return {
      ...base,
      rehearsalStatus: validation.status,
      publishReadyAfterApply: false,
      readinessBlockers: [],
      ownerNextStep: validation.ownerNextStep ?? "Stage and validate a fresh Lab card patch before rehearsing publish.",
      sequence: [
        `Stage a fresh patch for ${base.projectName || "this project"}.`,
        "Run rehearse_staged_lab_card_publish again.",
      ],
    };
  }

  const handoffPath = path.join(paths.repoRoot, validation.handoffFile);
  const handoffContent = await fs.readFile(assertSafeRead(handoffPath), "utf8");
  const labCard = parseStagedLabCard(handoffContent);
  if (!labCard?.name || !labCard.tagline) {
    return {
      ...base,
      rehearsalStatus: "invalid",
      reviewReady: false,
      publishReadyAfterApply: false,
      issues: [...base.issues, "Staged handoff Lab card could not be parsed for current readiness checks."],
      readinessBlockers: [],
      ownerNextStep: "Stage a fresh Lab card patch, then rehearse it again.",
      sequence: ["Stage a fresh patch.", "Run rehearse_staged_lab_card_publish again."],
    };
  }

  const liveReadiness = await inspectStagedLabCardReadiness(projects, labCard, source);
  const { publishReadyAfterApply, readinessBlockers } = liveReadiness;

  return {
    ...base,
    rehearsalStatus: publishReadyAfterApply ? "ready" : "needs-prep",
    publishReadyAfterApply,
    labCard,
    readiness: liveReadiness.readiness,
    readinessBlockers,
    reviewTokenIssued: false,
    ownerNextStep: publishReadyAfterApply
      ? "Review the staged files, validate once more for a fresh review token, then use controlled apply."
      : "Complete the listed route, screenshot, or icon prep and stage a fresh publish-ready handoff.",
    sequence: publishReadyAfterApply
      ? [
          `Call validate_staged_lab_card_patch with projectName: ${validation.projectName}.`,
          "Review the returned checksums, staged handoff, and patch; keep the fresh reviewToken private to this apply step.",
          `Call apply_staged_lab_card_patch with projectName: ${validation.projectName}, the fresh reviewToken, and confirm: true.`,
          "Run: cd portfolio-publisher-mcp && npm run smoke",
          "Review git status and the Lab page diff before committing.",
        ]
      : [
          "Complete every readiness blocker listed by this rehearsal.",
          "Run rehearse_staged_lab_card_publish again.",
          `Validate ${validation.projectName} again for a fresh review token, then use controlled apply.`,
        ],
    verificationCommand: "cd portfolio-publisher-mcp && npm run smoke",
  };
}

async function applyStagedLabCardPatch(projects, args, source) {
  if (args.confirm !== true) {
    return {
      applied: false,
      status: "confirmation-required",
      issues: ["Set confirm to true only after reviewing the staged handoff and patch."],
    };
  }

  if (!/^[a-f0-9]{64}$/.test(args.reviewToken)) {
    return {
      applied: false,
      status: "invalid-token",
      issues: ["reviewToken must be the 64-character token from staged patch validation."],
    };
  }

  const validation = await validateStagedLabCardPatch(projects, args.projectName, source);
  if (!validation.reviewReady || validation.status !== "ready") {
    return {
      applied: false,
      status: validation.status,
      issues: validation.issues,
      warnings: validation.warnings,
    };
  }
  if (validation.reviewToken !== args.reviewToken) {
    return {
      applied: false,
      status: "token-mismatch",
      issues: ["The review token does not match the current staged patch and Lab source."],
    };
  }

  const target = assertSafeLabPageWrite(paths.labPage);
  const lockPath = `${target}.portfolio-publisher.lock`;
  const tempPath = `${target}.portfolio-publisher-${process.pid}.tmp`;
  let lockHandle;
  let latestSource;
  let originalStat;
  let sourceReplaced = false;

  try {
    try {
      lockHandle = await fs.open(lockPath, "wx");
    } catch (error) {
      if (error.code === "EEXIST") {
        return {
          applied: false,
          status: "apply-locked",
          issues: ["Another controlled Lab card apply is in progress; retry after it finishes."],
        };
      }
      throw error;
    }

    latestSource = await readLabSource();
    const latestProjects = await listLabProjects();
    const lockedValidation = await validateStagedLabCardPatch(latestProjects, args.projectName, latestSource);
    if (!lockedValidation.reviewReady || lockedValidation.status !== "ready") {
      return {
        applied: false,
        status: lockedValidation.status,
        issues: lockedValidation.issues,
        warnings: lockedValidation.warnings,
      };
    }
    const patchPath = path.join(paths.repoRoot, lockedValidation.patchFile);
    const patchContent = await fs.readFile(assertSafeRead(patchPath), "utf8");
    if (sha256(`${patchContent}\0${latestSource}`) !== args.reviewToken) {
      return {
        applied: false,
        status: "stale",
        issues: ["The Lab source or staged patch changed after review; validate again."],
      };
    }

    const handoffPath = path.join(paths.repoRoot, lockedValidation.handoffFile);
    const handoffContent = await fs.readFile(assertSafeRead(handoffPath), "utf8");
    const handoffCard = handoffContent.match(/## Lab card object\s+```ts\n([\s\S]*?)\n```/)?.[1];
    const labCard = parseStagedLabCard(handoffContent);
    if (!handoffCard || !labCard?.name || !labCard.tagline) {
      return { applied: false, status: "invalid", issues: ["Staged handoff is missing a valid Lab card object."] };
    }
    const liveReadiness = await inspectStagedLabCardReadiness(latestProjects, labCard, latestSource);
    if (!liveReadiness.publishReadyAfterApply) {
      return {
        applied: false,
        status: "prep-required",
        issues: liveReadiness.readinessBlockers,
        readiness: liveReadiness.readiness,
      };
    }

    const insertionLine = lockedValidation.insertionLine;
    const lines = latestSource.split("\n");
    if (!lines[insertionLine - 1]?.includes("const projects = [")) {
      return { applied: false, status: "stale", issues: ["The Lab insertion point changed after review."] };
    }
    lines.splice(insertionLine, 0, ...handoffCard.split("\n"));
    const nextSource = lines.join("\n");
    originalStat = await fs.stat(target);

    await fs.writeFile(tempPath, nextSource, { encoding: "utf8", mode: originalStat.mode });
    await fs.rename(tempPath, target);
    sourceReplaced = true;
    const updatedProjects = await listLabProjects();
    const matches = updatedProjects.filter((project) => slugifyProjectName(project.name) === validation.slug);
    if (matches.length !== 1) {
      await fs.writeFile(target, latestSource, { encoding: "utf8", mode: originalStat.mode });
      sourceReplaced = false;
      return {
        applied: false,
        status: "verification-failed",
        issues: ["Post-apply verification did not find exactly one new Lab card."],
      };
    }

    return {
      applied: true,
      status: "applied",
      projectName: lockedValidation.projectName,
      slug: lockedValidation.slug,
      targetFile: lockedValidation.targetFile,
      readinessVerifiedUnderLock: true,
      sourceSha256: sha256(nextSource),
      stagedArtifactsRetained: true,
      ownerNextStep: "Review the Lab page diff, run npm run smoke, then commit intentionally.",
      verificationCommand: "cd portfolio-publisher-mcp && npm run smoke",
    };
  } catch (error) {
    if (sourceReplaced && latestSource && originalStat) {
      await fs.writeFile(target, latestSource, { encoding: "utf8", mode: originalStat.mode });
    }
    return { applied: false, status: "apply-failed", issues: [error.message] };
  } finally {
    await fs.rm(tempPath, { force: true });
    if (lockHandle) {
      await lockHandle.close();
      await fs.rm(lockPath, { force: true });
    }
  }
}

async function discardStagedLabCardPatch(args) {
  if (args.confirm !== true) {
    return {
      discarded: false,
      status: "confirmation-required",
      issues: ["Set confirm to true only after deciding the staged review artifacts are no longer needed."],
    };
  }

  const projectName = normalizeDraftValue(args.projectName);
  const slug = slugifyProjectName(projectName);
  if (!projectName || !slug) {
    return {
      discarded: false,
      status: "invalid-request",
      issues: ["Project name must contain letters or numbers."],
    };
  }

  const generatedDir = path.join(paths.projectDir, "generated");
  const baseName = `${slug}-lab-card`;
  const patchPath = path.join(generatedDir, `${baseName}.patch`);
  const handoffPath = path.join(generatedDir, `${baseName}.md`);
  const files = [toRepoRelative(patchPath), toRepoRelative(handoffPath)];

  try {
    await Promise.all([
      fs.access(assertSafeRead(patchPath)),
      fs.access(assertSafeRead(handoffPath)),
    ]);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {
        discarded: false,
        status: "missing",
        projectName,
        slug,
        files,
        issues: ["The staged patch or handoff file is missing; no files were deleted."],
      };
    }
    throw error;
  }

  await Promise.all([fs.rm(patchPath), fs.rm(handoffPath)]);
  return {
    discarded: true,
    status: "discarded",
    projectName,
    slug,
    filesDeleted: files,
    sourceFilesChanged: false,
    ownerNextStep: "Stage a fresh Lab card patch if this project still needs to be added.",
  };
}

function normalizeProjectQuery(value) {
  return String(value ?? "").trim();
}

function findMatchingProjects(projects, query) {
  const normalized = normalizeProjectQuery(query);
  if (!normalized) {
    return { matches: projects, query: normalized, issue: null };
  }

  const lowered = normalized.toLowerCase();
  const slugged = slugifyProjectName(normalized);

  const exact = projects.filter((project) => project.name.toLowerCase() === lowered);
  if (exact.length > 0) return { matches: exact, query: normalized, issue: null };

  const slugMatches = projects.filter((project) => slugifyProjectName(project.name) === slugged);
  if (slugMatches.length > 0) return { matches: slugMatches, query: normalized, issue: null };

  const contains = projects.filter((project) => project.name.toLowerCase().includes(lowered));
  if (contains.length === 1) return { matches: contains, query: normalized, issue: null };

  if (contains.length > 1) {
    return {
      matches: [],
      query: normalized,
      issue: `Project name is ambiguous. Matches: ${contains.map((project) => project.name).join(", ")}`,
    };
  }

  return { matches: [], query: normalized, issue: "Project is not listed on the Lab page." };
}

async function computeReadinessChecks(projects, labSource) {
  const source = labSource ?? await readLabSource();
  const iconInventory = await inspectLabThumbnailIcons(projects, source);
  const iconCards = new Map(iconInventory.cards.map((card) => [card.project, card]));
  const checks = await Promise.all(projects.map(async (project) => {
    const [asset, route] = await Promise.all([
      getProjectAssetStatus(project),
      getProjectRouteStatus(project),
    ]);
    const icon = iconCards.get(project.name) ?? {
      icon: project.icon || null,
      imported: false,
      exported: false,
      status: "missing-icon",
    };
    const blockers = [];

    if (!project.name) blockers.push("Missing project name.");
    if (!project.tagline) blockers.push("Missing tagline.");
    if (!project.status) blockers.push("Missing status.");
    if (!project.url) blockers.push("Missing URL or route.");
    if (route.status === "invalid-route-path") {
      blockers.push(route.issue);
    } else if (route.status === "missing-route-file") {
      blockers.push(`Local route file not found: ${route.file}`);
    }
    if (!project.image) blockers.push("Missing screenshot image path.");
    if (asset.status === "invalid-image-path") {
      blockers.push(getAssetReadinessBlocker(asset, project.image));
    } else if (project.image && !asset.exists) {
      blockers.push(getAssetReadinessBlocker(asset, project.image));
    }
    if (!project.icon) {
      blockers.push("Missing Lab thumbnail icon component.");
    } else {
      if (!icon.imported) blockers.push(`Lab thumbnail icon is not imported on the Lab page: ${project.icon}`);
      if (!icon.exported) blockers.push(`Lab thumbnail icon is not exported from LabThumbnails.tsx: ${project.icon}`);
    }

    const screenshotSuggested =
      !project.image || (project.image && !asset.exists)
        ? suggestedScreenshotPath(project.name)
        : null;

    return {
      project: project.name,
      ready: blockers.length === 0,
      blockers,
      url: project.url,
      image: project.image,
      route,
      icon,
      screenshotSuggested,
    };
  }));

  return {
    checked: checks.length,
    ready: checks.filter((check) => check.ready).length,
    checks,
  };
}

function formatReadinessReport({ checked, ready, checks, projectName }) {
  const lines = [];
  const now = new Date().toISOString();
  const scopeLabel = projectName ? `Project: ${projectName}` : "Scope: all Lab projects";

  lines.push("# Publish readiness report");
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push(scopeLabel);
  lines.push("");
  lines.push(`Ready: ${ready}/${checked}`);
  lines.push("");

  const notReady = checks.filter((check) => !check.ready);
  if (notReady.length === 0) {
    lines.push("All checked projects look publish-ready.");
    return lines.join("\n");
  }

  lines.push("## Blockers");
  lines.push("");

  for (const check of notReady) {
    lines.push(`### ${check.project}`);
    lines.push("");
    for (const blocker of check.blockers) {
      lines.push(`- ${blocker}`);
    }
    if (check.screenshotSuggested) {
      lines.push(`- Suggested screenshot path: ${check.screenshotSuggested}`);
    }
    if (check.url) lines.push(`- URL: ${check.url}`);
    if (check.image) lines.push(`- Image: ${check.image}`);
    lines.push("");
  }

  lines.push("## Next actions");
  lines.push("");
  lines.push("- Capture missing screenshots and add them under `public/projects/`.");
  lines.push("- Ensure each Lab project has: `name`, `tagline`, `status`, `url`, `image`, and an imported/exported thumbnail `Icon`.");
  lines.push("");

  return lines.join("\n");
}

function formatPublishHandoff({ checks, projectName }) {
  const lines = [];
  const now = new Date().toISOString();
  const notReady = checks.filter((check) => !check.ready);
  const ready = checks.length - notReady.length;
  const scopeLabel = projectName ? `Project: ${projectName}` : "Scope: all Lab projects";

  lines.push("# Portfolio Lab publish handoff");
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push(scopeLabel);
  lines.push("");
  lines.push("## Status");
  lines.push("");
  lines.push(`- Ready projects: ${ready}/${checks.length}`);
  lines.push(`- Projects needing work: ${notReady.length}`);
  lines.push("");

  if (checks.length === 0) {
    lines.push("## Blockers");
    lines.push("");
    lines.push("- No matching Lab projects were found.");
    lines.push("");
    return lines.join("\n");
  }

  lines.push("## Owner checklist");
  lines.push("");
  lines.push("- [ ] Confirm every listed project should appear on the Lab page.");
  lines.push("- [ ] Capture or replace each missing screenshot under `public/projects/`.");
  lines.push("- [ ] Open every project URL or route and confirm it loads cleanly.");
  lines.push("- [ ] Re-run `npm run smoke` from `portfolio-publisher-mcp` before publishing.");
  lines.push("");

  lines.push("## Project tasks");
  lines.push("");

  for (const check of checks) {
    lines.push(`### ${check.project}`);
    lines.push("");
    lines.push(`- Status: ${check.ready ? "Ready" : "Needs work"}`);
    if (check.url) lines.push(`- URL: ${check.url}`);
    if (check.image) lines.push(`- Image: ${check.image}`);
    if (check.icon?.icon) lines.push(`- Icon: ${check.icon.icon} (imported: ${check.icon.imported ? "Yes" : "No"}; exported: ${check.icon.exported ? "Yes" : "No"})`);
    if (check.screenshotSuggested) {
      lines.push(`- Suggested screenshot path: ${check.screenshotSuggested}`);
    }

    if (check.blockers.length > 0) {
      for (const blocker of check.blockers) {
        lines.push(`- [ ] ${blocker}`);
      }
    } else {
      lines.push("- [x] Required Lab card fields, screenshot file, and thumbnail icon are present.");
    }

    lines.push("");
  }

  lines.push("## Verification");
  lines.push("");
  lines.push("```bash");
  lines.push("cd portfolio-publisher-mcp");
  lines.push("npm run smoke");
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

function classifyNextPublishTask(project, asset, readiness) {
  const capture = getScreenshotCapture(project, asset);
  const missingFieldBlockers = readiness.blockers.filter((blocker) => !blocker.startsWith("Screenshot file not found"));
  const actions = [];
  let focus = "Ready for owner review";
  let priorityScore = 0;

  if (!project.url) {
    focus = "Add URL or route";
    priorityScore += 90;
    actions.push("Add a working external URL or local route to the Lab card.");
  }

  if (!project.image) {
    focus = project.url ? "Add screenshot path and capture image" : focus;
    priorityScore += project.url ? 100 : 60;
    actions.push(`Set image to ${capture.suggestedImage}.`);
  } else if (!asset.exists) {
    focus = project.url ? "Capture missing screenshot" : focus;
    priorityScore += project.url ? 110 : 70;
    actions.push(`Create the screenshot file at ${asset.file ?? capture.suggestedImage}.`);
  }

  for (const blocker of missingFieldBlockers) {
    if (blocker.includes("Missing project name")) actions.push("Add the project name.");
    if (blocker.includes("Missing tagline")) actions.push("Add a one-line tagline.");
    if (blocker.includes("Missing status")) actions.push("Add a Lab status.");
    if (blocker.includes("Missing Lab thumbnail icon")) actions.push("Add an Icon component to the Lab card, import it on the Lab page, and export it from LabThumbnails.tsx.");
    if (blocker.includes("not imported on the Lab page")) actions.push("Import the Lab thumbnail icon on the Lab page.");
    if (blocker.includes("not exported from LabThumbnails.tsx")) actions.push("Export the Lab thumbnail icon from app/components/LabThumbnails.tsx.");
  }

  if (readiness.ready) {
    actions.push("Open the project URL and confirm the visible experience is ready to publish.");
  } else if (actions.length === 0) {
    actions.push("Resolve the listed blockers, then re-run the smoke test.");
  }

  if (capture.captureReady && !asset.exists) priorityScore += 20;
  priorityScore += readiness.blockers.length * 5;

  return {
    project: project.name,
    priorityScore,
    ready: readiness.ready,
    focus,
    blockers: readiness.blockers,
    captureTarget: capture.captureTarget,
    captureType: capture.captureType,
    suggestedScreenshot: readiness.screenshotSuggested,
    nextActions: [...new Set(actions)],
  };
}

async function prioritizePublishTasks(projects) {
  const [readiness, assets] = await Promise.all([
    computeReadinessChecks(projects),
    Promise.all(projects.map(getProjectAssetStatus)),
  ]);

  const tasks = projects
    .map((project, index) => classifyNextPublishTask(project, assets[index], readiness.checks[index]))
    .sort((left, right) => {
      if (left.ready !== right.ready) return left.ready ? 1 : -1;
      if (right.priorityScore !== left.priorityScore) return right.priorityScore - left.priorityScore;
      return left.project.localeCompare(right.project);
    })
    .map((task, index) => ({
      rank: index + 1,
      project: task.project,
      ready: task.ready,
      focus: task.focus,
      blockers: task.blockers,
      captureTarget: task.captureTarget,
      captureType: task.captureType,
      suggestedScreenshot: task.suggestedScreenshot,
      nextActions: task.nextActions,
    }));

  return {
    checked: readiness.checked,
    ready: readiness.ready,
    needsWork: readiness.checked - readiness.ready,
    topPriority: tasks.find((task) => !task.ready)?.project ?? null,
    tasks,
  };
}

function countBy(values, getKey) {
  return values.reduce((counts, value) => {
    const key = getKey(value) || "Unknown";
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
}

function formatCounts(counts) {
  const entries = Object.entries(counts).sort(([left], [right]) => left.localeCompare(right));
  if (entries.length === 0) return "None";
  return entries.map(([key, count]) => `${key}: ${count}`).join(", ");
}

function formatLabPublishDigest({ projects, readiness, routes, priorities }) {
  const lines = [];
  const now = new Date().toISOString();
  const missingScreenshots = readiness.checks.filter((check) => check.blockers.some((blocker) =>
    blocker.startsWith("Missing screenshot") || blocker.startsWith("Screenshot file not found")
  ));
  const iconIssues = readiness.checks.filter((check) => check.blockers.some((blocker) =>
    blocker.includes("thumbnail icon") || blocker.includes("Lab thumbnail icon")
  ));
  const routeIssues = routes.filter((route) =>
    route.status === "missing-url" ||
    route.status === "missing-route-file" ||
    route.status === "invalid-route-path"
  );
  const topTask = priorities.tasks.find((task) => !task.ready) ?? priorities.tasks[0] ?? null;

  lines.push("# Portfolio Lab publish digest");
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push("");

  lines.push("## Inventory");
  lines.push("");
  lines.push(`- Projects listed: ${projects.length}`);
  lines.push(`- Status mix: ${formatCounts(countBy(projects, (project) => project.status))}`);
  lines.push(`- Ready for owner review: ${readiness.ready}/${readiness.checked}`);
  lines.push("");

  lines.push("## Coverage");
  lines.push("");
  lines.push(`- Local routes: ${routes.filter((route) => route.type === "local-route").length}`);
  lines.push(`- External URLs: ${routes.filter((route) => route.type === "external-url").length}`);
  lines.push(`- Missing URLs or route files: ${routeIssues.length}`);
  lines.push(`- Missing screenshots: ${missingScreenshots.length}`);
  lines.push(`- Thumbnail icon issues: ${iconIssues.length}`);
  lines.push("");

  lines.push("## Current priority");
  lines.push("");
  if (topTask) {
    lines.push(`- Project: ${topTask.project}`);
    lines.push(`- Focus: ${topTask.focus}`);
    if (topTask.captureTarget) lines.push(`- Screenshot target: ${topTask.captureTarget}`);
    for (const action of topTask.nextActions.slice(0, 3)) {
      lines.push(`- [ ] ${action}`);
    }
  } else {
    lines.push("- No Lab projects were found.");
  }
  lines.push("");

  lines.push("## Owner next step");
  lines.push("");
  if (missingScreenshots.length > 0) {
    lines.push("- Capture the highest-priority missing screenshot, then re-run `npm run smoke`.");
  } else if (routeIssues.length > 0) {
    lines.push("- Add URLs or route files for projects with route blockers, then re-run `npm run smoke`.");
  } else if (iconIssues.length > 0) {
    lines.push("- Fix the highest-priority thumbnail icon import/export issue, then re-run `npm run smoke`.");
  } else {
    lines.push("- Open the listed URLs/routes for visual review, then publish the Lab update.");
  }
  lines.push("");

  return lines.join("\n");
}

function formatProjectPublishBrief({ project, readiness, asset, task, requestedProjectName }) {
  const lines = [];
  const now = new Date().toISOString();
  const routeFile = localRouteFile(project.url);
  const currentImageFile = asset.file ?? publicImageFile(project.image);
  const suggestedImage = task.suggestedScreenshot ?? project.image ?? suggestedScreenshotPath(project.name);
  const suggestedImageFile = publicImageFile(suggestedImage);
  const scopeLabel = requestedProjectName
    ? `Requested project: ${requestedProjectName}`
    : "Requested project: current top priority";

  lines.push(`# Project publish brief: ${project.name}`);
  lines.push("");
  lines.push(`Generated: ${now}`);
  lines.push(scopeLabel);
  lines.push("");

  lines.push("## Status");
  lines.push("");
  lines.push(`- Publish status: ${readiness.ready ? "Ready for owner review" : "Needs work"}`);
  lines.push(`- Current focus: ${task.focus}`);
  if (project.status) lines.push(`- Lab badge: ${project.status}`);
  if (task.captureTarget) lines.push(`- Screenshot target: ${task.captureTarget}`);
  lines.push("");

  lines.push("## Lab card copy");
  lines.push("");
  lines.push(`- Name: ${project.name || "Missing"}`);
  lines.push(`- Tagline: ${project.tagline || "Missing"}`);
  lines.push(`- URL: ${project.url || "Missing"}`);
  lines.push(`- Image: ${project.image || "Missing"}`);
  lines.push(`- Icon: ${project.icon || "Missing"}`);
  lines.push("");

  lines.push("## Files to check");
  lines.push("");
  if (routeFile) lines.push(`- Route: ${routeFile}`);
  if (currentImageFile) lines.push(`- Current image file: ${currentImageFile}`);
  lines.push("- Thumbnail component: app/components/LabThumbnails.tsx");
  if (suggestedImageFile && suggestedImageFile !== currentImageFile) {
    lines.push(`- Suggested image file: ${suggestedImageFile}`);
  }
  if (!routeFile && !currentImageFile && !suggestedImageFile) {
    lines.push("- No route or screenshot file can be checked until the Lab card has a URL and image path.");
  }
  lines.push("");

  lines.push("## Blockers");
  lines.push("");
  if (readiness.blockers.length > 0) {
    for (const blocker of readiness.blockers) lines.push(`- ${blocker}`);
  } else {
    lines.push("- No required Lab card blockers found.");
  }
  lines.push("");

  lines.push("## Next actions");
  lines.push("");
  for (const action of task.nextActions) lines.push(`- [ ] ${action}`);
  lines.push("- [ ] Re-run `npm run smoke` from `portfolio-publisher-mcp` after changes.");
  lines.push("");

  lines.push("## Verification command");
  lines.push("");
  lines.push("```bash");
  lines.push("cd portfolio-publisher-mcp");
  lines.push("npm run smoke");
  lines.push("```");
  lines.push("");

  return lines.join("\n");
}

async function createProjectPublishBrief(projects, projectName) {
  const requestedProjectName = normalizeProjectQuery(projectName);
  let matches = [];

  if (requestedProjectName) {
    const result = findMatchingProjects(projects, requestedProjectName);
    if (result.issue) {
      return [
        `# Project publish brief: ${result.query || "Unknown project"}`,
        "",
        `Generated: ${new Date().toISOString()}`,
        `Requested project: ${result.query}`,
        "",
        "## Status",
        "",
        "- Publish status: Needs work",
        "- Current focus: Find the matching Lab project",
        "",
        "## Blockers",
        "",
        `- ${result.issue}`,
        "",
      ].join("\n");
    }
    matches = result.matches;
  } else {
    const priorities = await prioritizePublishTasks(projects);
    const topProjectName = priorities.topPriority ?? priorities.tasks[0]?.project ?? "";
    matches = projects.filter((project) => project.name === topProjectName);
  }

  const project = matches[0];
  if (!project) {
    return [
      "# Project publish brief",
      "",
      `Generated: ${new Date().toISOString()}`,
      "",
      "## Blockers",
      "",
      "- No Lab projects were found.",
      "",
    ].join("\n");
  }

  const [readinessResult, asset] = await Promise.all([
    computeReadinessChecks([project]),
    getProjectAssetStatus(project),
  ]);
  const readiness = readinessResult.checks[0];
  const task = classifyNextPublishTask(project, asset, readiness);

  return formatProjectPublishBrief({
    project,
    readiness,
    asset,
    task,
    requestedProjectName: requestedProjectName || null,
  });
}

export async function callTool(name, args = {}) {
  const argIssue = validateToolArguments(name, args);
  if (argIssue) return errorResult(`Invalid arguments for ${name}: ${argIssue}`);

  if (name === "inspect_lab_surface") {
    return textResult(await inspectLabSurface());
  }

  if (name === "inspect_portfolio_migration_options") {
    return textResult(await inspectPortfolioMigrationOptions());
  }

  if (name === "create_portfolio_migration_decision_packet") {
    return textResult(await createPortfolioMigrationDecisionPacket());
  }

  if (name === "verify_portfolio_migration_candidate") {
    return textResult(await verifyPortfolioMigrationCandidate(args.candidateId, args.expectedFingerprint));
  }

  if (name === "create_portfolio_migration_planning_packet") {
    return textResult(await createPortfolioMigrationPlanningPacket(args.candidateId, args.expectedFingerprint));
  }

  if (name === "create_portfolio_migration_brief") {
    return textResult({
      format: "markdown",
      markdown: formatPortfolioMigrationBrief(await inspectPortfolioMigrationOptions()),
    });
  }

  if (name === "list_lab_projects") {
    const projects = await listLabProjects();
    return textResult({
      count: projects.length,
      projects,
    });
  }

  if (name === "inspect_lab_format") {
    return textResult({
      labPage: "app/lab/page.tsx",
      projectFields: ["name", "tagline", "image", "url", "status", "Icon"],
      currentPattern: "Projects are stored in a hard-coded `projects` array and rendered as cards.",
      screenshotConvention: "Images should use public paths such as /projects/project-name.png.",
      routeConvention: "Interactive tools should usually live under app/tools/<slug>/page.tsx.",
      iconConvention:
        "Cards use an Icon component from app/components/LabThumbnails.tsx as the screenshot fallback.",
      statusValuesSeen: ["Live", "Running", "Internal", "Demo", "Built"],
      allowedReadScope: [
        paths.appDir,
        paths.labPage,
        paths.publicDir,
        paths.projectsDir,
      ],
    });
  }

  if (name === "validate_lab_assets") {
    const projects = await listLabProjects();
    const assets = await Promise.all(projects.map(getProjectAssetStatus));
    return textResult({
      checked: assets.length,
      missing: assets.filter((asset) => !asset.exists).length,
      assets,
    });
  }

  if (name === "validate_lab_routes") {
    const projects = await listLabProjects();
    const routes = await Promise.all(projects.map(getProjectRouteStatus));
    return textResult({
      checked: routes.length,
      local: routes.filter((route) => route.type === "local-route").length,
      external: routes.filter((route) => route.type === "external-url").length,
      missing: routes.filter((route) =>
        route.status === "missing-url" ||
        route.status === "missing-route-file" ||
        route.status === "invalid-route-path"
      ).length,
      routes,
    });
  }

  if (name === "list_screenshot_queue") {
    const projects = await listLabProjects();
    const queue = await buildScreenshotQueue(projects);

    return textResult({
      queued: queue.length,
      captureReady: queue.filter((item) => item.captureReady).length,
      blocked: queue.filter((item) => !item.captureReady).length,
      queue,
    });
  }

  if (name === "create_screenshot_capture_plan") {
    const projects = await listLabProjects();
    const queue = await buildScreenshotQueue(projects);

    return textResult(formatScreenshotCapturePlan(queue));
  }

  if (name === "draft_lab_project_card") {
    const projects = await listLabProjects();
    return textResult(draftLabProjectCard(projects, args));
  }

  if (name === "create_lab_card_patch_preview") {
    const projects = await listLabProjects();
    return textResult(formatLabCardPatchPreview(draftLabProjectCard(projects, args)));
  }

  if (name === "create_lab_card_patch_artifact") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(formatLabCardPatchArtifact(draftLabProjectCard(projects, args), source));
  }

  if (name === "validate_lab_card_patch_artifact") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    const draft = draftLabProjectCard(projects, args);
    return textResult(await validateLabCardPatchArtifact(projects, draft, source));
  }

  if (name === "preview_lab_card_update") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await previewLabCardUpdate(projects, args, source));
  }

  if (name === "stage_lab_card_update_artifact") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await stageLabCardUpdateArtifact(projects, args, source));
  }

  if (name === "validate_staged_lab_card_update") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await validateStagedLabCardUpdate(projects, args, source));
  }

  if (name === "rehearse_staged_lab_card_update") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await rehearseStagedLabCardUpdate(projects, args, source));
  }

  if (name === "apply_staged_lab_card_update") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await applyStagedLabCardUpdate(projects, args, source));
  }

  if (name === "discard_staged_lab_card_update") {
    return textResult(await discardStagedLabCardUpdate(args));
  }

  if (name === "list_staged_lab_card_updates") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await listStagedLabCardUpdates(projects, source, args));
  }

  if (name === "create_staged_lab_card_update_review_report") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    const inventory = await listStagedLabCardUpdates(projects, source, args);
    return textResult({
      format: "markdown",
      markdown: formatStagedLabCardUpdateReviewReport(inventory),
      totalChecked: inventory.totalChecked,
      checked: inventory.checked,
      returned: inventory.returned,
      filters: inventory.filters,
      pagination: inventory.pagination,
      sourceFilesChanged: false,
    });
  }

  if (name === "create_next_staged_lab_card_update_packet") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await createNextStagedLabCardUpdatePacket(projects, source));
  }

  if (name === "select_next_staged_lab_card_update") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await selectNextStagedLabCardUpdate(projects, source));
  }

  if (name === "verify_lab_card_update_closeout") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await verifyLabCardUpdateCloseout(projects, source, args));
  }

  if (name === "stage_lab_card_patch_artifact") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await stageLabCardPatchArtifact(projects, args, source));
  }

  if (name === "list_staged_lab_card_patches") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await listStagedLabCardPatches(projects, source, args));
  }

  if (name === "create_staged_lab_card_review_report") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    const inventory = await listStagedLabCardPatches(projects, source, args);
    return textResult({
      format: "markdown",
      markdown: formatStagedLabCardReviewReport(inventory),
      totalChecked: inventory.totalChecked,
      checked: inventory.checked,
      returned: inventory.returned,
      filters: inventory.filters,
      pagination: inventory.pagination,
      sourceFilesChanged: false,
    });
  }

  if (name === "select_next_staged_lab_card_publish") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await selectNextStagedLabCardPublish(projects, source));
  }

  if (name === "create_next_staged_lab_card_publish_packet") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await createNextStagedLabCardPublishPacket(projects, source));
  }

  if (name === "verify_lab_card_publish_closeout") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await verifyLabCardPublishCloseout(projects, source, args));
  }

  if (name === "validate_staged_lab_card_patch") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await validateStagedLabCardPatch(projects, args.projectName, source));
  }

  if (name === "rehearse_staged_lab_card_publish") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await rehearseStagedLabCardPublish(projects, args.projectName, source));
  }

  if (name === "apply_staged_lab_card_patch") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await applyStagedLabCardPatch(projects, args, source));
  }

  if (name === "discard_staged_lab_card_patch") {
    return textResult(await discardStagedLabCardPatch(args));
  }

  if (name === "inspect_lab_thumbnail_icons") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    return textResult(await inspectLabThumbnailIcons(projects, source));
  }

  if (name === "create_lab_thumbnail_icon_report") {
    const [projects, source] = await Promise.all([listLabProjects(), readLabSource()]);
    const inventory = await inspectLabThumbnailIcons(projects, source);
    return textResult(formatLabThumbnailIconReport(inventory));
  }

  if (name === "publish_readiness_check") {
    const projects = await listLabProjects();
    const { matches, issue, query } = findMatchingProjects(projects, args.projectName);

    if (issue) {
      return textResult({
        projectName: query,
        ready: false,
        blockers: [issue],
      });
    }

    return textResult(await computeReadinessChecks(matches));
  }

  if (name === "publish_readiness_report") {
    const projects = await listLabProjects();
    const projectName = normalizeProjectQuery(args.projectName);
    const { matches, issue, query } = findMatchingProjects(projects, projectName);

    if (issue) {
      return textResult(
        [
          "# Publish readiness report",
          "",
          `Generated: ${new Date().toISOString()}`,
          `Project: ${query}`,
          "",
          "Ready: 0/0",
          "",
          "## Blockers",
          "",
          `- ${issue}`,
          "",
        ].join("\n")
      );
    }

    const readiness = await computeReadinessChecks(matches);
    return textResult(formatReadinessReport({ ...readiness, projectName: projectName || null }));
  }

  if (name === "create_publish_handoff") {
    const projects = await listLabProjects();
    const projectName = normalizeProjectQuery(args.projectName);
    const { matches, issue, query } = findMatchingProjects(projects, projectName);

    if (issue) {
      return textResult(
        formatPublishHandoff({
          checks: [{
            project: query || "Unknown project",
            ready: false,
            blockers: [issue],
            url: "",
            image: "",
            screenshotSuggested: null,
          }],
          projectName: query || null,
        })
      );
    }

    const readiness = await computeReadinessChecks(matches);
    return textResult(formatPublishHandoff({ checks: readiness.checks, projectName: projectName || null }));
  }

  if (name === "create_project_publish_brief") {
    const projects = await listLabProjects();
    return textResult(await createProjectPublishBrief(projects, args.projectName));
  }

  if (name === "create_lab_publish_digest") {
    const projects = await listLabProjects();
    const [readiness, routes, priorities] = await Promise.all([
      computeReadinessChecks(projects),
      Promise.all(projects.map(getProjectRouteStatus)),
      prioritizePublishTasks(projects),
    ]);
    return textResult(formatLabPublishDigest({ projects, readiness, routes, priorities }));
  }

  if (name === "audit_lab_card_copy") {
    const projects = await listLabProjects();
    return textResult(auditLabCardCopy(projects));
  }

  if (name === "create_lab_copy_audit_report") {
    const projects = await listLabProjects();
    return textResult(formatLabCopyAuditReport(auditLabCardCopy(projects)));
  }

  if (name === "prioritize_publish_tasks") {
    const projects = await listLabProjects();
    return textResult(await prioritizePublishTasks(projects));
  }

  if (name === "suggest_next_lab_project") {
    const projects = await listLabProjects();
    const existingNames = new Set(projects.map((project) => project.name.toLowerCase()));
    const candidates = [
      idea("Portfolio Publisher MCP", "MCP server", "Turns the portfolio itself into a safe, AI-manageable publishing system."),
      idea("Website Change Monitor", "Python automation", "Tracks public website changes, screenshots diffs, and produces a weekly intelligence report."),
      idea("GitHub Builder Dashboard", "Local analytics dashboard", "Visualizes project velocity, commit themes, and visible builder progress across repos."),
      idea("AI Tool Directory Radar", "Scraper plus static report", "Scrapes public AI tool directories and publishes trend snapshots without a production API."),
      idea("Local Knowledge Graph Builder", "Python parser plus visualization", "Turns markdown notes or articles into an explorable topic graph."),
      idea("Automation Workflow Auditor", "Static workflow inspector", "Reads exported automation files and explains triggers, actions, risks, and missing safeguards."),
      idea("Prompt Pattern Library Compiler", "Static content pipeline", "Turns saved prompt examples into a searchable local library and portfolio artifact."),
    ].filter((candidate) => !existingNames.has(candidate.name.toLowerCase()));

    const count = Number.isFinite(args.count) ? Math.max(1, Math.min(Number(args.count), 10)) : 5;
    return textResult({
      count: Math.min(count, candidates.length),
      ideas: candidates.slice(0, count),
    });
  }

  return {
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
    isError: true,
  };
}
