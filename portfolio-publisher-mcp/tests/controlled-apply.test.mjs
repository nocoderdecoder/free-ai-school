import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { callTool } from "../src/tools/handlers.mjs";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLqAQAAAABJRU5ErkJggg==",
  "base64",
);

async function writeFixture(repoRoot) {
  const labPage = path.join(repoRoot, "app", "lab", "page.tsx");
  const thumbnails = path.join(repoRoot, "app", "components", "LabThumbnails.tsx");
  await Promise.all([
    fs.mkdir(path.dirname(labPage), { recursive: true }),
    fs.mkdir(path.dirname(thumbnails), { recursive: true }),
    fs.mkdir(path.join(repoRoot, "portfolio-publisher-mcp", "generated"), { recursive: true }),
    fs.mkdir(path.join(repoRoot, "public", "projects"), { recursive: true }),
  ]);
  await fs.writeFile(
    labPage,
    [
      'import { FixtureIcon } from "../components/LabThumbnails";',
      "",
      "const projects = [",
      "];",
      "",
      "export default function LabPage() {",
      "  return projects.length;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    thumbnails,
    "export function FixtureIcon() { return null; }\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(repoRoot, ".gitignore"),
    "portfolio-publisher-mcp/generated/\n",
    "utf8",
  );
  return labPage;
}

function createClient(repoRoot) {
  const server = spawn(process.execPath, ["src/server.mjs"], {
    cwd: projectDir,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORTFOLIO_PUBLISHER_TEST_REPO_ROOT: repoRoot,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const responses = new Map();
  const waiting = new Map();
  const lines = readline.createInterface({ input: server.stdout });
  lines.on("line", (line) => {
    const response = JSON.parse(line);
    responses.set(response.id, response);
    waiting.get(response.id)?.(response);
    waiting.delete(response.id);
  });
  let nextId = 1;

  return {
    server,
    async call(name, args) {
      const id = nextId++;
      server.stdin.write(`${JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      })}\n`);
      const response = responses.get(id) ?? await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Timed out waiting for response ${id}`)), 2_000);
        waiting.set(id, (value) => {
          clearTimeout(timeout);
          resolve(value);
        });
      });
      assert.equal(response.error, undefined);
      return JSON.parse(response.result.content[0].text);
    },
    async close() {
      server.kill();
      await once(server, "exit");
      lines.close();
    },
  };
}

async function listApplyArtifacts(labPage) {
  const entries = await fs.readdir(path.dirname(labPage));
  return entries.filter((name) => name.includes(".portfolio-publisher"));
}

async function runGit(repoRoot, args) {
  const child = spawn("git", args, { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => stdout.push(chunk));
  child.stderr.on("data", (chunk) => stderr.push(chunk));
  const [exitCode] = await once(child, "exit");
  assert.equal(exitCode, 0, Buffer.concat(stderr).toString("utf8"));
  return Buffer.concat(stdout).toString("utf8");
}

async function initializeGitFixture(repoRoot) {
  await runGit(repoRoot, ["init"]);
  await runGit(repoRoot, ["add", "."]);
  await runGit(repoRoot, [
    "-c", "user.name=Portfolio Publisher Test",
    "-c", "user.email=portfolio-publisher-test@example.com",
    "commit", "-m", "fixture baseline",
  ]);
}

async function createFixtureClient(t) {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "portfolio-publisher-mcp-"));
  const labPage = await writeFixture(repoRoot);
  const client = createClient(repoRoot);
  t.after(async () => {
    await client.close();
    await fs.rm(repoRoot, { recursive: true, force: true });
  });
  return { repoRoot, labPage, client };
}

test("migration verification rejects malformed reviewed fingerprints before reading the repository", async () => {
  const result = await callTool("verify_portfolio_migration_candidate", {
    candidateId: "work-independent-projects",
    expectedFingerprint: "sha256:not-a-real-fingerprint",
  });

  assert.equal(result.isError, true);
  assert.equal(
    result.content[0].text,
    "Invalid arguments for verify_portfolio_migration_candidate: expectedFingerprint must match the required format",
  );
});

test("migration-option discovery is read-only and does not promote a new target", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const workPage = path.join(repoRoot, "app", "work", "page.tsx");
  const toolsPage = path.join(repoRoot, "app", "tools", "page.tsx");
  await Promise.all([
    fs.mkdir(path.dirname(workPage), { recursive: true }),
    fs.mkdir(path.dirname(toolsPage), { recursive: true }),
  ]);
  await fs.writeFile(labPage, 'import { redirect } from "next/navigation";\nexport default function Lab() { redirect("/work#projects"); }\n', "utf8");
  await fs.writeFile(workPage, 'const projects = [{ "name": "Project", "href": "/project", "description": "Example" }];\nprojects.map((project) => { return <article>{project?.name}{project["href"]}{project?.["description"]}</article>; });\n', "utf8");
  await fs.writeFile(toolsPage, 'const TOOLS = [{ slug: "tool", name: "Tool", tagline: "Example", status: "Live", icon: "x" }];\nTOOLS.map(async (tool) => `${tool.slug}${tool.name}${tool.tagline}${tool.status}${tool.icon}`);\n', "utf8");
  const before = await fs.readFile(labPage, "utf8");

  const options = await client.call("inspect_portfolio_migration_options", {});
  const brief = await client.call("create_portfolio_migration_brief", {});
  const decisionPacket = await client.call("create_portfolio_migration_decision_packet", {});
  const workFingerprint = `sha256:${options.candidates[0].sourceFingerprint.digest}`;
  const verification = await client.call("verify_portfolio_migration_candidate", {
    candidateId: "work-independent-projects",
    expectedFingerprint: workFingerprint,
  });
  const blockedPlanningPacket = await client.call("create_portfolio_migration_planning_packet", {
    candidateId: "work-independent-projects",
    expectedFingerprint: workFingerprint,
  });
  const unknownCandidate = await client.call("verify_portfolio_migration_candidate", {
    candidateId: "not-a-candidate",
    expectedFingerprint: workFingerprint,
  });

  assert.equal(options.status, "migration-required");
  assert.equal(options.writeEnabled, false);
  assert.equal(options.candidates.length, 2);
  assert.ok(options.candidates.every((candidate) => candidate.compatibleWithLegacyPublisher === false));
  assert.ok(options.candidates.every((candidate) => candidate.sourceFingerprint?.algorithm === "sha256"));
  assert.ok(options.candidates.every((candidate) => /^[a-f0-9]{64}$/.test(candidate.sourceFingerprint?.digest ?? "")));
  assert.deepEqual(options.candidates.map((candidate) => candidate.status), ["candidate", "candidate"]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.entryCount), [1, 1]);
  assert.deepEqual(options.candidates[0].sampleEntries, [{ name: "Project", href: "/project", description: "Example" }]);
  assert.deepEqual(options.candidates[1].sampleEntries, [{ slug: "tool", name: "Tool", tagline: "Example", status: "Live", icon: "x" }]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.schemaCoverage), [
    {
      total: 1,
      complete: 1,
      incomplete: 0,
      fields: [
        { field: "name", present: 1, missing: 0 },
        { field: "href", present: 1, missing: 0 },
        { field: "description", present: 1, missing: 0 },
      ],
      incompleteEntries: [],
    },
    {
      total: 1,
      complete: 1,
      incomplete: 0,
      fields: [
        { field: "slug", present: 1, missing: 0 },
        { field: "name", present: 1, missing: 0 },
        { field: "tagline", present: 1, missing: 0 },
        { field: "status", present: 1, missing: 0 },
        { field: "icon", present: 1, missing: 0 },
      ],
      incompleteEntries: [],
    },
  ]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.legacyFieldMapping), [
    {
      fields: [
        { field: "name", strategy: "copy", sourceField: "name" },
        { field: "tagline", strategy: "copy", sourceField: "description" },
        { field: "image", strategy: "new-field", sourceField: null },
        { field: "url", strategy: "copy", sourceField: "href" },
        { field: "status", strategy: "new-field", sourceField: null },
        { field: "icon", strategy: "new-field", sourceField: null },
      ],
      copiedFields: ["name", "tagline", "url"],
      derivedFields: [],
      requiredNewFields: ["image", "status", "icon"],
      preservesLegacyContract: false,
    },
    {
      fields: [
        { field: "name", strategy: "copy", sourceField: "name" },
        { field: "tagline", strategy: "copy", sourceField: "tagline" },
        { field: "image", strategy: "new-field", sourceField: null },
        { field: "url", strategy: "derived", sourceField: "slug" },
        { field: "status", strategy: "copy", sourceField: "status" },
        { field: "icon", strategy: "copy", sourceField: "icon" },
      ],
      copiedFields: ["name", "tagline", "status", "icon"],
      derivedFields: ["url"],
      requiredNewFields: ["image"],
      preservesLegacyContract: false,
    },
  ]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.routeCoverage), [
    {
      total: 1,
      ready: 0,
      external: 0,
      blocked: 1,
      samples: [{ entry: "Project", route: "/project", status: "missing-route-file", file: "app/project/page.tsx" }],
    },
    {
      total: 1,
      ready: 0,
      external: 0,
      blocked: 1,
      samples: [{ entry: "Tool", route: "/tools/tool", status: "missing-route-file", file: "app/tools/tool/page.tsx" }],
    },
  ]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.rendererCoverage), [
    {
      rendererDetected: true,
      parameter: "project",
      renderedFields: ["name", "href", "description"],
      missingFields: [],
    },
    {
      rendererDetected: true,
      parameter: "tool",
      renderedFields: ["slug", "name", "tagline", "status", "icon"],
      missingFields: [],
    },
  ]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.migrationReadiness), [
    {
      status: "needs-repair",
      readyForPlanning: false,
      blockers: ["1 candidate route is missing or invalid locally."],
      notes: [],
    },
    {
      status: "needs-repair",
      readyForPlanning: false,
      blockers: ["1 candidate route is missing or invalid locally."],
      notes: [],
    },
  ]);
  assert.deepEqual(options.candidates.map((candidate) => candidate.migrationEffort), [
    {
      requiredFieldAdditions: 3,
      incompleteCards: 0,
      blockedRoutes: 1,
      rendererFieldGaps: 0,
      totalKnownTasks: 4,
    },
    {
      requiredFieldAdditions: 1,
      incompleteCards: 0,
      blockedRoutes: 1,
      rendererFieldGaps: 0,
      totalKnownTasks: 2,
    },
  ]);
  assert.match(options.ownerNextStep, /does not select or modify/);
  assert.equal(brief.format, "markdown");
  assert.match(brief.markdown, /^# Portfolio publisher migration brief/m);
  assert.match(brief.markdown, /app\/work\/page\.tsx/);
  assert.match(brief.markdown, /Reviewed source fingerprint: `sha256:[a-f0-9]{64}`/);
  assert.match(brief.markdown, /app\/tools\/page\.tsx/);
  assert.match(brief.markdown, /Current entries detected: 1/);
  assert.match(brief.markdown, /Schema coverage: 1 complete, 0 incomplete/);
  assert.match(brief.markdown, /Field coverage: `name` 1\/1, `href` 1\/1, `description` 1\/1/);
  assert.match(brief.markdown, /Legacy card mapping: copy `name`, `tagline`, `url`; derive none; add `image`, `status`, `icon`/);
  assert.match(brief.markdown, /Renderer coverage: uses `name`, `href`, `description`/);
  assert.match(brief.markdown, /Sample cards:/);
  assert.match(brief.markdown, /Local route evidence: 0 ready, 1 blocked/);
  assert.match(brief.markdown, /Migration planning: needs repair/);
  assert.match(brief.markdown, /Known migration work: 4 tasks — 3 field additions, 0 incomplete cards, 1 blocked local route, 0 renderer field gaps/);
  assert.match(brief.markdown, /Planning blockers:/);
  assert.match(brief.markdown, /Route samples:/);
  assert.match(brief.markdown, /Write access: disabled/);
  assert.match(brief.markdown, /does not select or modify/);
  assert.match(brief.markdown, /fingerprint must match the reviewed registry/);
  assert.equal(decisionPacket.status, "owner-selection-required");
  assert.equal(decisionPacket.writeEnabled, false);
  assert.deepEqual(decisionPacket.planningReadyCandidateIds, []);
  assert.deepEqual(decisionPacket.candidates.map((candidate) => ({
    id: candidate.id,
    planningReady: candidate.planningReady,
    totalKnownTasks: candidate.knownMigrationWork.total,
    blockedLocalRoutes: candidate.localRouteCoverage.blocked,
  })), [
    { id: "work-independent-projects", planningReady: false, totalKnownTasks: 4, blockedLocalRoutes: 1 },
    { id: "tools-catalog", planningReady: false, totalKnownTasks: 2, blockedLocalRoutes: 1 },
  ]);
  assert.match(decisionPacket.markdown, /^# Portfolio migration decision packet/m);
  assert.match(decisionPacket.markdown, /does not rank, select, authorize, or modify/);
  assert.match(decisionPacket.markdown, /Owner review checklist/);
  assert.match(decisionPacket.markdown, /work-independent-projects/);
  assert.match(decisionPacket.markdown, /tools-catalog/);
  assert.match(decisionPacket.markdown, /Write access: disabled/);
  assert.deepEqual(verification, {
    writeEnabled: false,
    candidateId: "work-independent-projects",
    expectedFingerprint: workFingerprint,
    currentFingerprint: workFingerprint,
    fingerprintMatches: true,
    planningReady: false,
    planningBlockers: ["1 candidate route is missing or invalid locally."],
    status: "verified",
    candidate: {
      id: "work-independent-projects",
      targetFile: "app/work/page.tsx",
      publicRoute: "/work#projects",
      status: "candidate",
      migrationReadiness: {
        status: "needs-repair",
        readyForPlanning: false,
        blockers: ["1 candidate route is missing or invalid locally."],
        notes: [],
      },
      migrationEffort: {
        requiredFieldAdditions: 3,
        incompleteCards: 0,
        blockedRoutes: 1,
        rendererFieldGaps: 0,
        totalKnownTasks: 4,
      },
    },
    ownerNextStep: "The reviewed source still matches, but it is not ready for target-specific migration planning. Repair the listed planning blockers, re-run the migration brief, and verify its new fingerprint; publishing stays disabled.",
  });
  assert.equal(unknownCandidate.status, "unknown-candidate");
  assert.equal(unknownCandidate.writeEnabled, false);
  assert.deepEqual(unknownCandidate.availableCandidateIds, ["work-independent-projects", "tools-catalog"]);
  assert.deepEqual(blockedPlanningPacket, {
    writeEnabled: false,
    candidateId: "work-independent-projects",
    expectedFingerprint: workFingerprint,
    verificationStatus: "verified",
    fingerprintMatches: true,
    planningReady: false,
    status: "planning-blocked",
    planningBlockers: ["1 candidate route is missing or invalid locally."],
    ownerNextStep: "The reviewed source still matches, but it is not ready for target-specific migration planning. Repair the listed planning blockers, re-run the migration brief, and verify its new fingerprint; publishing stays disabled.",
  });

  await fs.appendFile(workPage, "// source drift\n", "utf8");
  const driftedVerification = await client.call("verify_portfolio_migration_candidate", {
    candidateId: "work-independent-projects",
    expectedFingerprint: workFingerprint,
  });
  assert.equal(driftedVerification.status, "fingerprint-mismatch");
  assert.equal(driftedVerification.fingerprintMatches, false);
  assert.equal(driftedVerification.planningReady, false);
  assert.deepEqual(driftedVerification.planningBlockers, ["1 candidate route is missing or invalid locally."]);
  assert.notEqual(driftedVerification.currentFingerprint, workFingerprint);
  assert.equal(await fs.readFile(labPage, "utf8"), before);
});

test("migration-option discovery identifies incomplete candidate cards without enabling writes", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const workPage = path.join(repoRoot, "app", "work", "page.tsx");
  await fs.mkdir(path.dirname(workPage), { recursive: true });
  await fs.writeFile(labPage, 'import { redirect } from "next/navigation";\nexport default function Lab() { redirect("/work#projects"); }\n', "utf8");
  await fs.writeFile(workPage, [
    'const projects = [',
    '  { name: "Complete", href: "/learn", description: "Ready" },',
    '  { name: "Missing description", href: "/learn" },',
    '  { name: "Blank href", href: "", description: "Blocked" },',
    '];',
    'projects.map((project) => project.name);',
  ].join("\n"), "utf8");

  const options = await client.call("inspect_portfolio_migration_options", {});
  const brief = await client.call("create_portfolio_migration_brief", {});
  const workCandidate = options.candidates.find((candidate) => candidate.id === "work-independent-projects");

  assert.equal(options.writeEnabled, false);
  assert.deepEqual(workCandidate.schemaCoverage, {
    total: 3,
    complete: 1,
    incomplete: 2,
    fields: [
      { field: "name", present: 3, missing: 0 },
      { field: "href", present: 2, missing: 1 },
      { field: "description", present: 2, missing: 1 },
    ],
    incompleteEntries: [
      { entry: "Missing description", missingFields: ["description"] },
      { entry: "Blank href", missingFields: ["href"] },
    ],
  });
  assert.match(brief.markdown, /Schema coverage: 1 complete, 2 incomplete/);
  assert.match(brief.markdown, /Incomplete card samples:/);
  assert.match(brief.markdown, /Missing description: missing `description`/);
  assert.match(brief.markdown, /Blank href: missing `href`/);
  assert.deepEqual(workCandidate.migrationReadiness, {
    status: "needs-repair",
    readyForPlanning: false,
    blockers: [
      "2 candidate cards are missing required fields.",
      "Card renderer does not reference required fields: href, description.",
      "3 candidate routes are missing or invalid locally.",
    ],
    notes: [],
  });
  assert.deepEqual(workCandidate.migrationEffort, {
    requiredFieldAdditions: 3,
    incompleteCards: 2,
    blockedRoutes: 3,
    rendererFieldGaps: 2,
    totalKnownTasks: 10,
  });
  assert.match(brief.markdown, /Known migration work: 10 tasks — 3 field additions, 2 incomplete cards, 3 blocked local routes, 2 renderer field gaps/);
  assert.deepEqual(workCandidate.rendererCoverage, {
    rendererDetected: true,
    parameter: "project",
    renderedFields: ["name"],
    missingFields: ["href", "description"],
  });
  assert.match(brief.markdown, /Renderer fields still missing: `href`, `description`/);
});

test("migration-option discovery preserves card copy containing delimiters", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const toolsPage = path.join(repoRoot, "app", "tools", "page.tsx");
  await fs.mkdir(path.dirname(toolsPage), { recursive: true });
  await fs.writeFile(labPage, 'import { redirect } from "next/navigation";\nexport default function Lab() { redirect("/tools"); }\n', "utf8");
  await fs.writeFile(toolsPage, [
    "const TOOLS = [",
    "  { slug: 'delimiters', name: 'Delimiter Tool', tagline: 'Supports [brackets] and {braces}.', status: 'Live', icon: '🔎' },",
    "  // A comment containing ] and } must not close the registry.",
    "  { slug: 'second-tool', name: 'Second Tool', tagline: 'Still discovered.', status: 'Live', icon: '🧭' },",
    "];",
    "TOOLS.map((tool) => `${tool.slug}${tool.name}${tool.tagline}${tool.status}${tool.icon}`);",
  ].join("\n"), "utf8");

  const options = await client.call("inspect_portfolio_migration_options", {});
  const toolsCandidate = options.candidates.find((candidate) => candidate.id === "tools-catalog");

  assert.equal(toolsCandidate.status, "candidate");
  assert.equal(toolsCandidate.entryCount, 2);
  assert.deepEqual(toolsCandidate.sampleEntries, [
    {
      slug: "delimiters",
      name: "Delimiter Tool",
      tagline: "Supports [brackets] and {braces}.",
      status: "Live",
      icon: "🔎",
    },
    {
      slug: "second-tool",
      name: "Second Tool",
      tagline: "Still discovered.",
      status: "Live",
      icon: "🧭",
    },
  ]);
  assert.deepEqual(toolsCandidate.schemaCoverage, {
    total: 2,
    complete: 2,
    incomplete: 0,
    fields: [
      { field: "slug", present: 2, missing: 0 },
      { field: "name", present: 2, missing: 0 },
      { field: "tagline", present: 2, missing: 0 },
      { field: "status", present: 2, missing: 0 },
      { field: "icon", present: 2, missing: 0 },
    ],
    incompleteEntries: [],
  });
});

test("Lab card update preview is exact, read-only, and readiness checked", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const surface = await client.call("inspect_lab_surface", {});
  assert.equal(surface.status, "ready");
  assert.equal(surface.targetFile, "app/lab/page.tsx");
  assert.equal(surface.redirectTarget, null);
  const existingCard = [
    "  {",
    '    name: "Existing Fixture",',
    '    tagline: "Existing copy stays unchanged",',
    '    image: "",',
    '    url: "",',
    '    status: "Built",',
    "    Icon: FixtureIcon,",
    "  },",
  ].join("\n");
  const emptySource = await fs.readFile(labPage, "utf8");
  const source = emptySource.replace("const projects = [\n];", `const projects = [\n${existingCard}\n];`);
  await fs.writeFile(labPage, source, "utf8");
  await fs.writeFile(path.join(repoRoot, "public", "projects", "existing-fixture.png"), TEST_PNG);

  const preview = await client.call("preview_lab_card_update", {
    projectName: "Existing Fixture",
    url: "https://example.com/existing-fixture",
    image: "/projects/existing-fixture.png",
  });
  assert.equal(preview.status, "ready");
  assert.equal(preview.readyToStage, true);
  assert.equal(preview.publishReadyAfterApply, true);
  assert.deepEqual(preview.changedFields, ["url", "image"]);
  assert.equal(preview.currentCard.tagline, preview.proposedCard.tagline);
  assert.match(preview.unifiedDiff, /^--- a\/app\/lab\/page\.tsx/m);
  assert.match(preview.unifiedDiff, /^-    url: "",$/m);
  assert.match(preview.unifiedDiff, /^\+    url: "https:\/\/example\.com\/existing-fixture",$/m);
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const stagedUpdate = await client.call("stage_lab_card_update_artifact", {
    projectName: "Existing Fixture",
    url: "https://example.com/existing-fixture",
    image: "/projects/existing-fixture.png",
  });
  assert.equal(stagedUpdate.staged, true);
  assert.equal(stagedUpdate.applyAvailable, false);
  assert.equal(stagedUpdate.sourceFilesChanged, false);
  assert.deepEqual(stagedUpdate.changedFields, ["url", "image"]);
  assert.equal(stagedUpdate.filesWritten.length, 3);
  const manifest = JSON.parse(await fs.readFile(path.join(repoRoot, stagedUpdate.manifestFile), "utf8"));
  assert.equal(manifest.kind, "lab-card-update-review");
  assert.equal(manifest.applyAvailable, false);
  assert.equal(manifest.targetFile, "app/lab/page.tsx");
  assert.equal(manifest.checksums.sourceSha256.length, 64);
  assert.equal(manifest.checksums.patchSha256.length, 64);
  assert.equal(manifest.checksums.handoffSha256.length, 64);
  assert.match(await fs.readFile(path.join(repoRoot, stagedUpdate.handoffFile), "utf8"), /review-only/);
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const updateValidation = await client.call("validate_staged_lab_card_update", {
    projectName: "Existing Fixture",
  });
  assert.equal(updateValidation.status, "ready");
  assert.equal(updateValidation.valid, true);
  assert.equal(updateValidation.integrity, "verified");
  assert.equal(updateValidation.applyAvailable, true);
  assert.match(updateValidation.reviewToken, /^[a-f0-9]{64}$/);
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const rehearsal = await client.call("rehearse_staged_lab_card_update", {
    projectName: "Existing Fixture",
  });
  assert.equal(rehearsal.status, "ready");
  assert.equal(rehearsal.rehearsalOnly, true);
  assert.equal(rehearsal.readyToApply, true);
  assert.equal(rehearsal.applyAvailable, false);
  assert.equal(rehearsal.validation.reviewToken, undefined);
  assert.deepEqual(rehearsal.changedFields, ["url", "image"]);
  assert.equal(rehearsal.reviewFiles.length, 3);
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const confirmationRequired = await client.call("apply_staged_lab_card_update", {
    projectName: "Existing Fixture",
    reviewToken: updateValidation.reviewToken,
    confirm: false,
  });
  assert.equal(confirmationRequired.status, "confirmation-required");
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const lockPath = `${labPage}.portfolio-publisher-update.lock`;
  await fs.writeFile(lockPath, "locked", "utf8");
  const locked = await client.call("apply_staged_lab_card_update", {
    projectName: "Existing Fixture",
    reviewToken: updateValidation.reviewToken,
    confirm: true,
  });
  assert.equal(locked.status, "apply-locked");
  assert.equal(await fs.readFile(labPage, "utf8"), source);
  await fs.rm(lockPath);

  const tokenMismatch = await client.call("apply_staged_lab_card_update", {
    projectName: "Existing Fixture",
    reviewToken: "0".repeat(64),
    confirm: true,
  });
  assert.equal(tokenMismatch.status, "token-mismatch");
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const appliedUpdate = await client.call("apply_staged_lab_card_update", {
    projectName: "Existing Fixture",
    reviewToken: updateValidation.reviewToken,
    confirm: true,
  });
  assert.equal(appliedUpdate.status, "applied");
  assert.equal(appliedUpdate.applied, true);
  assert.deepEqual(appliedUpdate.changedFields, ["url", "image"]);
  const updatedSource = await fs.readFile(labPage, "utf8");
  assert.match(updatedSource, /url: "https:\/\/example\.com\/existing-fixture"/);
  assert.match(updatedSource, /image: "\/projects\/existing-fixture\.png"/);
  assert.deepEqual(await listApplyArtifacts(labPage), []);
  const updateCloseout = await client.call("verify_lab_card_update_closeout", {
    projectName: "Existing Fixture",
    runSmoke: false,
  });
  assert.equal(updateCloseout.closeoutKind, "update");
  assert.equal(updateCloseout.closeoutStatus, "needs-attention");
  assert.equal(updateCloseout.sourceFilesChanged, false);
  assert.equal(updateCloseout.project.name, "Existing Fixture");
  assert.equal(updateCloseout.cardCount, 1);
  assert.equal(updateCloseout.localReadinessReady, true);
  assert.equal(updateCloseout.smoke.ran, false);
  assert.match(updateCloseout.markdown, /# Lab card update closeout/);
  assert.ok(updateCloseout.blockers.some((blocker) => blocker.includes("Smoke verification was not run")));
  const replay = await client.call("apply_staged_lab_card_update", {
    projectName: "Existing Fixture",
    reviewToken: updateValidation.reviewToken,
    confirm: true,
  });
  assert.equal(replay.applied, false);
  assert.equal(replay.status, "stale");
  await fs.writeFile(labPage, source, "utf8");

  await fs.appendFile(path.join(repoRoot, stagedUpdate.patchFile), "# tampered\n", "utf8");
  const tamperedUpdate = await client.call("validate_staged_lab_card_update", {
    projectName: "Existing Fixture",
  });
  assert.equal(tamperedUpdate.status, "invalid");
  assert.equal(tamperedUpdate.integrity, "artifact-integrity");
  assert.ok(tamperedUpdate.issues.some((issue) => issue.includes("patch checksum")));
  await fs.writeFile(path.join(repoRoot, stagedUpdate.patchFile), `${preview.unifiedDiff}\n`, "utf8");

  await fs.appendFile(labPage, "\n// source drift\n", "utf8");
  const staleUpdate = await client.call("validate_staged_lab_card_update", {
    projectName: "Existing Fixture",
  });
  assert.equal(staleUpdate.status, "stale");
  assert.equal(staleUpdate.integrity, "source-drift");
  const staleRehearsal = await client.call("rehearse_staged_lab_card_update", {
    projectName: "Existing Fixture",
  });
  assert.equal(staleRehearsal.status, "stale");
  assert.equal(staleRehearsal.readyToApply, false);
  assert.equal(staleRehearsal.validation.reviewToken, undefined);
  await fs.writeFile(labPage, source, "utf8");

  const noChange = await client.call("preview_lab_card_update", {
    projectName: "Existing Fixture",
    url: "",
  });
  assert.equal(noChange.status, "no-change");
  assert.equal(noChange.readyToStage, false);

  const missing = await client.call("preview_lab_card_update", {
    projectName: "Missing Fixture",
    image: "/projects/missing.png",
  });
  assert.equal(missing.status, "not-found");
  assert.equal(missing.sourceFilesChanged, false);

  const needsPrep = await client.call("preview_lab_card_update", {
    projectName: "Existing Fixture",
    image: "/projects/not-created.png",
  });
  assert.equal(needsPrep.status, "needs-prep");
  assert.equal(needsPrep.readyToStage, true);
  assert.ok(needsPrep.readinessBlockers.some((blocker) => blocker.includes("Screenshot file not found")));
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const blockedStage = await client.call("stage_lab_card_update_artifact", {
    projectName: "Existing Fixture",
    image: "/projects/not-created.png",
  });
  assert.equal(blockedStage.staged, false);
  assert.equal(blockedStage.status, "needs-prep");
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const confined = await client.call("preview_lab_card_update", {
    projectName: "Existing Fixture",
    url: "/../outside",
    image: "/../app/lab/page.tsx",
  });
  assert.equal(confined.status, "needs-prep");
  assert.ok(confined.readinessBlockers.some((blocker) => blocker.includes("inside the app directory")));
  assert.ok(confined.readinessBlockers.some((blocker) => blocker.includes("inside the public directory")));
  assert.equal(await fs.readFile(labPage, "utf8"), source);

  const restagedUpdate = await client.call("stage_lab_card_update_artifact", {
    projectName: "Existing Fixture",
    url: "https://example.com/discarded-update",
    image: "/projects/existing-fixture.png",
  });
  assert.equal(restagedUpdate.staged, true);
  const unconfirmedDiscard = await client.call("discard_staged_lab_card_update", {
    projectName: "Existing Fixture",
    confirm: false,
  });
  assert.equal(unconfirmedDiscard.status, "confirmation-required");
  assert.match(
    await fs.readFile(path.join(repoRoot, restagedUpdate.patchFile), "utf8"),
    /\+    url: "https:\/\/example\.com\/discarded-update",/,
  );

  const discardedUpdate = await client.call("discard_staged_lab_card_update", {
    projectName: "Existing Fixture",
    confirm: true,
  });
  assert.equal(discardedUpdate.status, "discarded");
  assert.equal(discardedUpdate.sourceFilesChanged, false);
  await assert.rejects(fs.access(path.join(repoRoot, restagedUpdate.patchFile)));
  await assert.rejects(fs.access(path.join(repoRoot, restagedUpdate.handoffFile)));
  await assert.rejects(fs.access(path.join(repoRoot, restagedUpdate.manifestFile)));

  const missingDiscard = await client.call("discard_staged_lab_card_update", {
    projectName: "Existing Fixture",
    confirm: true,
  });
  assert.equal(missingDiscard.status, "missing");
});

test("Lab screenshot readiness rejects empty files, directories, and symbolic links", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const projects = [
    ["Empty Screenshot", "/projects/empty.png"],
    ["Directory Screenshot", "/projects/directory.png"],
    ["Linked Screenshot", "/projects/linked.png"],
  ].map(([name, image]) => [
    "  {",
    `    name: \"${name}\",`,
    '    tagline: "Fixture card",',
    `    image: \"${image}\",`,
    '    url: "https://example.com/fixture",',
    '    status: "Built",',
    "    Icon: FixtureIcon,",
    "  },",
  ].join("\n")).join("\n");
  const source = (await fs.readFile(labPage, "utf8")).replace("const projects = [\n];", `const projects = [\n${projects}\n];`);
  await fs.writeFile(labPage, source, "utf8");
  await fs.writeFile(path.join(repoRoot, "public", "projects", "empty.png"), "", "utf8");
  await fs.mkdir(path.join(repoRoot, "public", "projects", "directory.png"));
  const outsideScreenshot = path.join(repoRoot, "outside-screenshot.png");
  await fs.writeFile(outsideScreenshot, TEST_PNG);
  await fs.symlink(outsideScreenshot, path.join(repoRoot, "public", "projects", "linked.png"));

  const assets = await client.call("validate_lab_assets", {});
  assert.deepEqual(assets.assets.map(({ project, status, exists }) => ({ project, status, exists })), [
    { project: "Empty Screenshot", status: "empty-file", exists: false },
    { project: "Directory Screenshot", status: "not-a-file", exists: false },
    { project: "Linked Screenshot", status: "symlink-not-allowed", exists: false },
  ]);

  const readiness = await client.call("publish_readiness_check", {});
  assert.equal(readiness.ready, 0);
  assert.ok(readiness.checks.find((check) => check.project === "Empty Screenshot")?.blockers
    .some((blocker) => blocker.includes("Screenshot image file is empty")));
  assert.ok(readiness.checks.find((check) => check.project === "Directory Screenshot")?.blockers
    .some((blocker) => blocker.includes("regular file")));
  assert.ok(readiness.checks.find((check) => check.project === "Linked Screenshot")?.blockers
    .some((blocker) => blocker.includes("symbolic links are not allowed")));
});

test("Lab screenshot readiness rejects non-image content behind a supported image path", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const source = (await fs.readFile(labPage, "utf8")).replace("const projects = [\n];", [
    "const projects = [",
    "  {",
    '    name: "Invalid Screenshot Content",',
    '    tagline: "A file that only looks like a screenshot",',
    '    image: "/projects/invalid-content.png",',
    '    url: "https://example.com/fixture",',
    '    status: "Built",',
    "    Icon: FixtureIcon,",
    "  },",
    "];",
  ].join("\n"));
  await fs.writeFile(labPage, source, "utf8");
  await fs.writeFile(path.join(repoRoot, "public", "projects", "invalid-content.png"), "not an image", "utf8");

  const assets = await client.call("validate_lab_assets", {});
  assert.deepEqual(assets.assets.map(({ project, status, exists }) => ({ project, status, exists })), [
    { project: "Invalid Screenshot Content", status: "invalid-image-content", exists: false },
  ]);

  const readiness = await client.call("publish_readiness_check", {});
  assert.equal(readiness.ready, 0);
  assert.ok(readiness.checks[0].blockers.some((blocker) => blocker.includes("does not match its PNG file extension")));
});

test("Lab screenshot readiness rejects truncated images with a valid file signature", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const source = await fs.readFile(labPage, "utf8");
  await fs.writeFile(
    labPage,
    source.replace("const projects = [\n];", [
      "const projects = [",
      "  {",
      '    name: "Truncated Screenshot",',
      '    tagline: "Has a PNG signature but no valid PNG structure",',
      '    image: "/projects/truncated.png",',
      '    url: "/tools/truncated",',
      '    status: "Built",',
      "    Icon: FixtureIcon,",
      "  },",
      "];",
    ].join("\n")),
    "utf8",
  );
  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "truncated.png"),
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]),
  );

  const assets = await client.call("validate_lab_assets", {});
  assert.deepEqual(assets.assets, [
    {
      project: "Truncated Screenshot",
      image: "/projects/truncated.png",
      status: "invalid-image-content",
      exists: false,
      file: "public/projects/truncated.png",
      size: 40,
      issue: "Screenshot image content does not match its PNG file extension or valid container structure; replace it with a rendered PNG image before publishing.",
    },
  ]);
});

test("publish readiness requires each Lab thumbnail icon to be present, imported, and exported", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const projects = [
    ["Ready Icon", "FixtureIcon"],
    ["Unavailable Icon", "MissingIcon"],
    ["No Icon", ""],
  ].map(([name, icon]) => [
    "  {",
    `    name: \"${name}\",`,
    '    tagline: "Fixture card",',
    `    image: \"/projects/${name.toLowerCase().replaceAll(" ", "-")}.png\",`,
    '    url: "https://example.com/fixture",',
    '    status: "Built",',
    icon ? `    Icon: ${icon},` : "",
    "  },",
  ].filter(Boolean).join("\n")).join("\n");
  const source = (await fs.readFile(labPage, "utf8")).replace("const projects = [\n];", `const projects = [\n${projects}\n];`);
  await fs.writeFile(labPage, source, "utf8");
  await Promise.all([
    fs.writeFile(path.join(repoRoot, "public", "projects", "ready-icon.png"), TEST_PNG),
    fs.writeFile(path.join(repoRoot, "public", "projects", "unavailable-icon.png"), TEST_PNG),
    fs.writeFile(path.join(repoRoot, "public", "projects", "no-icon.png"), TEST_PNG),
  ]);

  const readiness = await client.call("publish_readiness_check", {});
  assert.equal(readiness.ready, 1);
  const ready = readiness.checks.find((check) => check.project === "Ready Icon");
  const unavailable = readiness.checks.find((check) => check.project === "Unavailable Icon");
  const missing = readiness.checks.find((check) => check.project === "No Icon");
  assert.deepEqual(ready.icon, { project: "Ready Icon", icon: "FixtureIcon", imported: true, exported: true, status: "ok" });
  assert.ok(unavailable.blockers.some((blocker) => blocker.includes("not imported on the Lab page: MissingIcon")));
  assert.ok(unavailable.blockers.some((blocker) => blocker.includes("not exported from LabThumbnails.tsx: MissingIcon")));
  assert.ok(missing.blockers.includes("Missing Lab thumbnail icon component."));

  const priorities = await client.call("prioritize_publish_tasks", {});
  assert.ok(priorities.tasks.find((task) => task.project === "Unavailable Icon")?.nextActions
    .some((action) => action.includes("Import the Lab thumbnail icon")));
});

test("publish readiness accepts Lab thumbnail icons exported as constants", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const thumbnails = path.join(repoRoot, "app", "components", "LabThumbnails.tsx");
  const source = await fs.readFile(labPage, "utf8");
  await fs.writeFile(
    labPage,
    source
      .replace("{ FixtureIcon }", "{ FixtureIcon, ConstantIcon }")
      .replace(
        "const projects = [\n];",
        [
          "const projects = [",
          "  {",
          '    name: "Constant Export Fixture",',
          '    tagline: "Uses a const thumbnail export",',
          '    image: "/projects/constant-export-fixture.png",',
          '    url: "https://example.com/constant-export-fixture",',
          '    status: "Built",',
          "    Icon: ConstantIcon,",
          "  },",
          "];",
        ].join("\n"),
      ),
    "utf8",
  );
  await fs.writeFile(
    thumbnails,
    [
      "export function FixtureIcon() { return null; }",
      "export const ConstantIcon = () => null;",
      "",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "constant-export-fixture.png"),
    TEST_PNG,
  );

  const readiness = await client.call("publish_readiness_check", {
    projectName: "Constant Export Fixture",
  });
  assert.equal(readiness.ready, 1);
  assert.deepEqual(readiness.checks[0].icon, {
    project: "Constant Export Fixture",
    icon: "ConstantIcon",
    imported: true,
    exported: true,
    status: "ok",
  });

  const inventory = await client.call("inspect_lab_thumbnail_icons", {});
  assert.deepEqual(inventory.exportedIcons, ["ConstantIcon", "FixtureIcon"]);
  assert.equal(inventory.ready, true);
});

test("staged update inventory is read-only, ordered, filterable, and never returns review tokens", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const generatedDir = path.join(repoRoot, "portfolio-publisher-mcp", "generated");
  const source = await fs.readFile(labPage, "utf8");
  const existingCard = [
    "  {",
    '    name: "Existing Fixture",',
    '    tagline: "Existing copy stays unchanged",',
    '    image: "/projects/existing-fixture.png",',
    '    url: "https://example.com/existing",',
    '    status: "Built",',
    "    Icon: FixtureIcon,",
    "  },",
  ].join("\n");
  await fs.writeFile(labPage, source.replace("];", `${existingCard}\n];`), "utf8");
  await fs.writeFile(path.join(repoRoot, "public", "projects", "existing-fixture.png"), TEST_PNG);

  await client.call("stage_lab_card_update_artifact", {
    projectName: "Existing Fixture",
    url: "https://example.com/updated",
  });
  await Promise.all([
    fs.writeFile(path.join(generatedDir, "alpha-orphan-lab-card-update.patch"), "orphan", "utf8"),
    fs.writeFile(path.join(generatedDir, "alpha-orphan-lab-card-update.md"), "orphan", "utf8"),
    fs.writeFile(path.join(generatedDir, "beta-orphan-lab-card-update.md"), "orphan", "utf8"),
    fs.writeFile(path.join(generatedDir, "beta-orphan-lab-card-update.json"), "{}", "utf8"),
    fs.writeFile(path.join(generatedDir, "gamma-orphan-lab-card-update.patch"), "orphan", "utf8"),
    fs.writeFile(path.join(generatedDir, "gamma-orphan-lab-card-update.json"), "{}", "utf8"),
  ]);

  const inventory = await client.call("list_staged_lab_card_updates", {});
  assert.equal(await fs.readFile(labPage, "utf8"), source.replace("];", `${existingCard}\n];`));
  assert.deepEqual(inventory.items.map((item) => item.slug), [
    "alpha-orphan", "beta-orphan", "existing-fixture", "gamma-orphan",
  ]);
  assert.equal(inventory.ready, 1);
  assert.equal(inventory.publishReady, 1);
  assert.equal(inventory.incomplete, 3);
  assert.equal(inventory.totalChecked, 4);
  assert.ok(inventory.items.every((item) => !("reviewToken" in item)));
  assert.deepEqual(inventory.reasonCounts, {
    "source-drift": 0,
    "artifact-integrity": 0,
    "missing-patch": 1,
    "missing-handoff": 1,
    "missing-manifest": 1,
  });

  const publishReady = await client.call("list_staged_lab_card_updates", { publishReadyAfterApply: true });
  assert.equal(publishReady.checked, 1);
  assert.equal(publishReady.items[0].projectName, "Existing Fixture");
  assert.equal(publishReady.items[0].publishReadyAfterApply, true);
  assert.equal(publishReady.items[0].readiness.route.status, "external-url-not-checked");

  await fs.rm(path.join(repoRoot, "public", "projects", "existing-fixture.png"));
  const blocked = await client.call("list_staged_lab_card_updates", { publishReadyAfterApply: false });
  assert.equal(blocked.checked, 4);
  assert.ok(blocked.items.some((item) => item.projectName === "Existing Fixture" && item.readinessBlockers.some((blocker) => blocker.includes("Screenshot file not found"))));
  await fs.writeFile(path.join(repoRoot, "public", "projects", "existing-fixture.png"), TEST_PNG);

  const firstPage = await client.call("list_staged_lab_card_updates", { limit: 2 });
  assert.deepEqual(firstPage.items.map((item) => item.slug), ["alpha-orphan", "beta-orphan"]);
  assert.deepEqual(firstPage.pagination, { limit: 2, cursor: null, nextCursor: "beta-orphan", hasMore: true });

  const incomplete = await client.call("list_staged_lab_card_updates", { status: "incomplete", reason: "missing-manifest" });
  assert.equal(incomplete.checked, 1);
  assert.equal(incomplete.items[0].slug, "alpha-orphan");

  const report = await client.call("create_staged_lab_card_update_review_report", {
    status: "incomplete",
    limit: 2,
  });
  assert.equal(report.format, "markdown");
  assert.equal(report.sourceFilesChanged, false);
  assert.equal(report.returned, 2);
  assert.equal(report.pagination.nextCursor, "beta-orphan");
  assert.match(report.markdown, /# Staged Lab card update review report/);
  assert.match(report.markdown, /Queue: status `incomplete`/);
  assert.match(report.markdown, /alpha-orphan/);
  assert.match(report.markdown, /missing-manifest/);
  assert.ok(!report.markdown.includes("reviewToken"));
  assert.equal(await fs.readFile(labPage, "utf8"), source.replace("];", `${existingCard}\n];`));

  const packet = await client.call("create_next_staged_lab_card_update_packet", {});
  assert.equal(packet.selectionStatus, "ready");
  assert.equal(packet.sourceFilesChanged, false);
  assert.equal(packet.update.projectName, "Existing Fixture");
  assert.match(packet.markdown, /# Lab card update packet/);
  assert.match(packet.markdown, /https:\/\/example\.com\/updated/);
  assert.match(packet.markdown, /## Live readiness checked now/);
  assert.match(packet.markdown, /Screenshot: ok/);
  assert.match(packet.markdown, /Icon imported \/ exported: Yes \/ Yes/);
  assert.equal(packet.allReviewFilesExist, true);
  assert.deepEqual(packet.reviewFiles.map(({ type, exists }) => ({ type, exists })), [
    { type: "patch", exists: true },
    { type: "handoff", exists: true },
    { type: "manifest", exists: true },
    { type: "lab-page", exists: true },
    { type: "screenshot", exists: true },
    { type: "icon-definition", exists: true },
  ]);
  assert.match(packet.markdown, /## Files for review/);
  assert.match(packet.markdown, /existing-fixture-lab-card-update\.json/);
  assert.ok(!packet.markdown.includes("reviewToken"));
  assert.equal(await fs.readFile(labPage, "utf8"), source.replace("];", `${existingCard}\n];`));

  const selection = await client.call("select_next_staged_lab_card_update", {});
  assert.equal(selection.selectionStatus, "ready");
  assert.equal(selection.sourceFilesChanged, false);
  assert.equal(selection.totalChecked, 4);
  assert.equal(selection.reviewReadyQueued, 1);
  assert.equal(selection.readyQueued, 1);
  assert.equal(selection.selected.projectName, "Existing Fixture");
  assert.equal(selection.rehearsal.status, "ready");
  assert.equal(selection.rehearsal.readyToApply, true);
  assert.equal(selection.reviewTokenIssued, false);
  assert.doesNotMatch(JSON.stringify(selection), /reviewToken\"\s*:/);
  assert.equal(await fs.readFile(labPage, "utf8"), source.replace("];", `${existingCard}\n];`));

  await fs.rm(path.join(repoRoot, "public", "projects", "existing-fixture.png"));
  const blockedSelection = await client.call("select_next_staged_lab_card_update", {});
  assert.equal(blockedSelection.selectionStatus, "empty");
  assert.equal(blockedSelection.reviewReadyQueued, 0);
  assert.equal(blockedSelection.readyQueued, 0);
  assert.equal(blockedSelection.selected, null);
  assert.equal(blockedSelection.rehearsal, null);
  assert.equal(blockedSelection.reviewTokenIssued, false);
  assert.doesNotMatch(JSON.stringify(blockedSelection), /reviewToken\"\s*:/);

  const blockedPacket = await client.call("create_next_staged_lab_card_update_packet", {});
  assert.equal(blockedPacket.selectionStatus, "empty");
  assert.deepEqual(blockedPacket.reviewFiles, []);
  assert.equal(blockedPacket.allReviewFilesExist, false);
  assert.match(blockedPacket.markdown, /## No ready staged update/);
  await fs.writeFile(path.join(repoRoot, "public", "projects", "existing-fixture.png"), TEST_PNG);
});

test("controlled apply cleans up after prep rejection and successful apply", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const originalSource = await fs.readFile(labPage, "utf8");

  const projectName = "Hermetic Fixture";
  const stage = await client.call("stage_lab_card_patch_artifact", {
    name: projectName,
    tagline: "Proves controlled apply cleanup",
    url: "https://example.com/hermetic-fixture",
    image: "/projects/hermetic-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  assert.equal(stage.staged, true);

  const validation = await client.call("validate_staged_lab_card_patch", { projectName });
  assert.equal(validation.status, "ready");
  assert.equal(validation.staleReason, null);
  assert.equal(validation.invalidReason, null);
  assert.match(validation.reviewToken, /^[a-f0-9]{64}$/);

  const blocked = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: validation.reviewToken,
    confirm: true,
  });
  assert.equal(blocked.status, "prep-required");
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);
  assert.deepEqual(await listApplyArtifacts(labPage), []);

  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "hermetic-fixture.png"),
    TEST_PNG,
  );
  await initializeGitFixture(repoRoot);
  const applied = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: validation.reviewToken,
    confirm: true,
  });
  assert.equal(applied.status, "applied");
  assert.equal(applied.readinessVerifiedUnderLock, true);
  assert.match(await fs.readFile(labPage, "utf8"), /name: "Hermetic Fixture"/);
  assert.deepEqual(await listApplyArtifacts(labPage), []);

  await fs.appendFile(labPage, "// intentional whitespace regression  \n", "utf8");

  const closeout = await client.call("verify_lab_card_publish_closeout", {
    projectName,
    runSmoke: false,
  });
  assert.equal(closeout.closeoutStatus, "needs-attention");
  assert.equal(closeout.sourceFilesChanged, false);
  assert.equal(closeout.project.name, projectName);
  assert.equal(closeout.cardCount, 1);
  assert.equal(closeout.localReadinessReady, true);
  assert.equal(closeout.smoke.ran, false);
  assert.equal(closeout.repository.inspected, true);
  assert.deepEqual(closeout.repository.changedFiles, ["app/lab/page.tsx"]);
  assert.equal(closeout.repository.acceptableChangeScope, true);
  assert.equal(closeout.repository.whitespace.checked, true);
  assert.equal(closeout.repository.whitespace.passed, false);
  assert.match(closeout.repository.whitespace.output, /trailing whitespace/);
  assert.match(closeout.markdown, /# Lab card publish closeout/);
  assert.match(closeout.markdown, /Diff whitespace: Failed/);
  assert.match(closeout.markdown, /## Diagnostics/);
  assert.match(closeout.markdown, /### Git diff --check/);
  assert.match(closeout.markdown, /trailing whitespace/);
  assert.ok(closeout.blockers.some((blocker) => blocker.includes("Git diff check found whitespace errors")));
  assert.ok(closeout.blockers.some((blocker) => blocker.includes("Smoke verification was not run")));
});

test("public screenshot paths cannot escape the public directory", async (t) => {
  const { labPage, client } = await createFixtureClient(t);
  const projectName = "Traversal Fixture";
  const card = {
    name: projectName,
    tagline: "Must not treat a source file as a screenshot",
    url: "https://example.com/traversal-fixture",
    image: "/../app/lab/page.tsx",
    icon: "FixtureIcon",
  };

  const validation = await client.call("validate_lab_card_patch_artifact", card);
  assert.equal(validation.applyStatus, "needs-prep");
  assert.equal(validation.asset.status, "invalid-image-path");
  assert.equal(validation.asset.exists, false);
  assert.equal(validation.asset.file, null);
  assert.match(validation.asset.issue, /inside the public directory/);
  assert.ok(validation.readinessBlockers.some((blocker) => blocker.includes("inside the public directory")));

  const stage = await client.call("stage_lab_card_patch_artifact", {
    ...card,
    allowNeedsPrep: true,
  });
  assert.equal(stage.staged, true);

  const inventory = await client.call("list_staged_lab_card_patches", {});
  assert.equal(inventory.items[0].publishReadyAfterApply, false);
  assert.equal(inventory.items[0].readiness.asset.status, "invalid-image-path");
  assert.ok(inventory.items[0].readinessBlockers.some((blocker) => blocker.includes("inside the public directory")));

  const rehearsal = await client.call("rehearse_staged_lab_card_publish", { projectName });
  assert.equal(rehearsal.rehearsalStatus, "needs-prep");
  assert.equal(rehearsal.readiness.asset.status, "invalid-image-path");

  const publishPacket = await client.call("create_next_staged_lab_card_publish_packet", {});
  assert.equal(publishPacket.selectionStatus, "empty");
  assert.doesNotMatch(JSON.stringify(publishPacket), /reviewToken\"\s*:/);
  assert.equal((await fs.readFile(labPage, "utf8")).includes(projectName), false);
});

test("local route paths cannot escape the app directory", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const projectName = "Route Traversal Fixture";
  const card = {
    name: projectName,
    tagline: "Must not treat a repository file as a route",
    url: "/../portfolio-publisher-mcp/generated",
    image: "/projects/route-traversal-fixture.png",
    icon: "FixtureIcon",
  };
  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "route-traversal-fixture.png"),
    TEST_PNG,
  );
  await fs.writeFile(
    path.join(repoRoot, "portfolio-publisher-mcp", "generated", "page.tsx"),
    "export default function NotARoute() { return null; }\n",
    "utf8",
  );

  const validation = await client.call("validate_lab_card_patch_artifact", card);
  assert.equal(validation.applyStatus, "needs-prep");
  assert.equal(validation.route.status, "invalid-route-path");
  assert.equal(validation.route.exists, false);
  assert.equal(validation.route.file, null);
  assert.match(validation.route.issue, /inside the app directory/);
  assert.ok(validation.readinessBlockers.some((blocker) => blocker.includes("inside the app directory")));

  const stage = await client.call("stage_lab_card_patch_artifact", {
    ...card,
    allowNeedsPrep: true,
  });
  assert.equal(stage.staged, true);

  const inventory = await client.call("list_staged_lab_card_patches", {});
  assert.equal(inventory.items[0].publishReadyAfterApply, false);
  assert.equal(inventory.items[0].readiness.route.status, "invalid-route-path");

  const rehearsal = await client.call("rehearse_staged_lab_card_publish", { projectName });
  assert.equal(rehearsal.rehearsalStatus, "needs-prep");
  assert.equal(rehearsal.readiness.route.status, "invalid-route-path");

  const stagedValidation = await client.call("validate_staged_lab_card_patch", { projectName });
  const apply = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: stagedValidation.reviewToken,
    confirm: true,
  });
  assert.equal(apply.status, "prep-required");

  const publishPacket = await client.call("create_next_staged_lab_card_publish_packet", {});
  assert.equal(publishPacket.selectionStatus, "empty");
  assert.doesNotMatch(JSON.stringify(publishPacket), /reviewToken\"\s*:/);
  assert.equal((await fs.readFile(labPage, "utf8")).includes(projectName), false);
});

test("staged validation rejects structural and content tampering", async (t) => {
  const { repoRoot, client } = await createFixtureClient(t);
  const projectName = "Tamper Fixture";
  const stage = await client.call("stage_lab_card_patch_artifact", {
    name: projectName,
    tagline: "Original reviewed copy",
    url: "https://example.com/tamper-fixture",
    image: "/projects/tamper-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  const patchPath = path.join(repoRoot, stage.patchFile);
  const originalPatch = await fs.readFile(patchPath, "utf8");

  await fs.writeFile(
    patchPath,
    `${originalPatch}@@ -1,1 +1,1 @@\n-import { FixtureIcon } from "../components/LabThumbnails";\n+import { CompromisedIcon } from "../components/LabThumbnails";\n`,
    "utf8",
  );
  const structuralTamper = await client.call("validate_staged_lab_card_patch", { projectName });
  assert.equal(structuralTamper.status, "invalid");
  assert.equal(structuralTamper.staleReason, null);
  assert.equal(structuralTamper.invalidReason, "artifact-integrity");
  assert.equal(structuralTamper.reviewReady, false);
  assert.ok(structuralTamper.issues.some((issue) => issue.includes("exactly one projects-array hunk")));
  assert.ok(structuralTamper.issues.some((issue) => issue.includes("does not exactly match")));

  await fs.writeFile(
    patchPath,
    originalPatch.replace("Original reviewed copy", "Unexpected altered copy"),
    "utf8",
  );
  const contentTamper = await client.call("validate_staged_lab_card_patch", { projectName });
  assert.equal(contentTamper.status, "invalid");
  assert.equal(contentTamper.invalidReason, "artifact-integrity");
  assert.equal(contentTamper.reviewReady, false);
  assert.ok(contentTamper.issues.some((issue) => issue.includes("does not exactly match")));
});

test("controlled apply rejects contention, mismatched tokens, and replay", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const projectName = "Lock Fixture";
  await client.call("stage_lab_card_patch_artifact", {
    name: projectName,
    tagline: "Proves the single-writer boundary",
    url: "https://example.com/lock-fixture",
    image: "/projects/lock-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  const validation = await client.call("validate_staged_lab_card_patch", { projectName });
  const lockPath = `${labPage}.portfolio-publisher.lock`;
  await fs.writeFile(lockPath, "test lock", "utf8");

  const locked = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: validation.reviewToken,
    confirm: true,
  });
  assert.equal(locked.status, "apply-locked");
  assert.equal(locked.applied, false);
  await fs.rm(lockPath);

  const mismatch = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: "0".repeat(64),
    confirm: true,
  });
  assert.equal(mismatch.status, "token-mismatch");
  assert.equal(mismatch.applied, false);

  await fs.writeFile(path.join(repoRoot, "public", "projects", "lock-fixture.png"), TEST_PNG);
  const applied = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: validation.reviewToken,
    confirm: true,
  });
  assert.equal(applied.status, "applied");
  assert.equal(applied.applied, true);

  const replay = await client.call("apply_staged_lab_card_patch", {
    projectName,
    reviewToken: validation.reviewToken,
    confirm: true,
  });
  assert.equal(replay.status, "stale");
  assert.equal(replay.applied, false);
  assert.deepEqual(await listApplyArtifacts(labPage), []);
});

test("rehearsal is read-only and discard only removes the staged pair", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const projectName = "Lifecycle Fixture";
  const stage = await client.call("stage_lab_card_patch_artifact", {
    name: projectName,
    tagline: "Proves rehearsal and discard safety",
    url: "https://example.com/lifecycle-fixture",
    image: "/projects/lifecycle-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  const patchPath = path.join(repoRoot, stage.patchFile);
  const handoffPath = path.join(repoRoot, stage.handoffFile);
  const before = await Promise.all([
    fs.readFile(labPage, "utf8"),
    fs.readFile(patchPath, "utf8"),
    fs.readFile(handoffPath, "utf8"),
  ]);

  const needsPrep = await client.call("rehearse_staged_lab_card_publish", { projectName });
  assert.equal(needsPrep.rehearsalStatus, "needs-prep");
  assert.equal(needsPrep.previewOnly, true);
  assert.equal(needsPrep.sourceFilesChanged, false);
  assert.ok(needsPrep.readinessBlockers.some((blocker) => blocker.includes("Screenshot file not found")));

  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "lifecycle-fixture.png"),
    TEST_PNG,
  );
  const ready = await client.call("rehearse_staged_lab_card_publish", { projectName });
  assert.equal(ready.rehearsalStatus, "ready");
  assert.equal(ready.publishReadyAfterApply, true);
  assert.equal(ready.reviewTokenIssued, false);
  assert.equal("reviewToken" in ready, false);
  assert.deepEqual(await Promise.all([
    fs.readFile(labPage, "utf8"),
    fs.readFile(patchPath, "utf8"),
    fs.readFile(handoffPath, "utf8"),
  ]), before);

  const unconfirmed = await client.call("discard_staged_lab_card_patch", {
    projectName,
    confirm: false,
  });
  assert.equal(unconfirmed.status, "confirmation-required");
  assert.equal(await fs.readFile(labPage, "utf8"), before[0]);

  const discarded = await client.call("discard_staged_lab_card_patch", {
    projectName,
    confirm: true,
  });
  assert.equal(discarded.status, "discarded");
  assert.equal(discarded.discarded, true);
  assert.equal(discarded.sourceFilesChanged, false);
  assert.equal(discarded.filesDeleted.length, 2);
  assert.equal(await fs.readFile(labPage, "utf8"), before[0]);
  await assert.rejects(fs.access(patchPath), { code: "ENOENT" });
  await assert.rejects(fs.access(handoffPath), { code: "ENOENT" });

  const missing = await client.call("discard_staged_lab_card_patch", {
    projectName,
    confirm: true,
  });
  assert.equal(missing.status, "missing");
  assert.equal(missing.discarded, false);
});

test("staged inventory is ordered and recomputes live readiness", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const generatedDir = path.join(repoRoot, "portfolio-publisher-mcp", "generated");
  const originalSource = await fs.readFile(labPage, "utf8");

  const empty = await client.call("list_staged_lab_card_patches", {});
  assert.equal(empty.checked, 0);
  assert.equal(empty.totalChecked, 0);
  assert.equal(empty.returned, 0);
  assert.deepEqual(empty.filters, { status: null, reason: null, publishReadyAfterApply: null });
  assert.deepEqual(empty.pagination, {
    limit: null,
    cursor: null,
    nextCursor: null,
    hasMore: false,
  });
  assert.deepEqual(empty.reasonCounts, {
    stale: { "source-drift": 0, "already-applied": 0 },
    invalid: { "artifact-integrity": 0, "invalid-project-name": 0, "missing-handoff-title": 0 },
    incomplete: { "missing-patch": 0, "missing-handoff": 0 },
  });

  const emptySelection = await client.call("select_next_staged_lab_card_publish", {});
  assert.equal(emptySelection.selectionStatus, "empty");
  assert.equal(emptySelection.sourceFilesChanged, false);
  assert.equal(emptySelection.totalChecked, 0);
  assert.equal(emptySelection.publishReadyQueued, 0);
  assert.equal(emptySelection.selected, null);
  assert.equal(emptySelection.rehearsal, null);
  assert.equal(emptySelection.reviewTokenIssued, false);
  assert.doesNotMatch(JSON.stringify(emptySelection), /reviewToken\"\s*:/);

  const emptyPacket = await client.call("create_next_staged_lab_card_publish_packet", {});
  assert.equal(emptyPacket.format, "markdown");
  assert.equal(emptyPacket.selectionStatus, "empty");
  assert.equal(emptyPacket.sourceFilesChanged, false);
  assert.equal(emptyPacket.totalChecked, 0);
  assert.equal(emptyPacket.publishReadyQueued, 0);
  assert.equal(emptyPacket.selected, null);
  assert.deepEqual(emptyPacket.reviewFiles, []);
  assert.equal(emptyPacket.allReviewFilesExist, false);
  assert.equal(emptyPacket.reviewTokenIssued, false);
  assert.match(emptyPacket.markdown, /# Lab card publish packet/);
  assert.match(emptyPacket.markdown, /## No card selected/);
  assert.doesNotMatch(emptyPacket.markdown, /reviewToken|[a-f0-9]{64}/);
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);

  await client.call("stage_lab_card_patch_artifact", {
    name: "Zulu Fixture",
    tagline: "Starts with a missing screenshot",
    url: "https://example.com/zulu-fixture",
    image: "/projects/zulu-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  await client.call("stage_lab_card_patch_artifact", {
    name: "Beta Fixture",
    tagline: "Has all companion files ready",
    url: "/tools/beta-fixture",
    image: "/projects/beta-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  const betaRoute = path.join(repoRoot, "app", "tools", "beta-fixture", "page.tsx");
  await fs.mkdir(path.dirname(betaRoute), { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(repoRoot, "public", "projects", "beta-fixture.png"), TEST_PNG),
    fs.writeFile(betaRoute, "export default function Page() { return null; }\n", "utf8"),
  ]);
  await Promise.all([
    fs.writeFile(path.join(generatedDir, "alpha-orphan-lab-card.patch"), "orphan", "utf8"),
    fs.writeFile(path.join(generatedDir, "gamma-orphan-lab-card.md"), "# Orphan\n", "utf8"),
  ]);

  const before = await client.call("list_staged_lab_card_patches", {});
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);
  assert.ok(before.items.every((item) => !("reviewToken" in item)));
  assert.deepEqual(before.items.map((item) => item.slug), [
    "alpha-orphan",
    "beta-fixture",
    "gamma-orphan",
    "zulu-fixture",
  ]);
  assert.deepEqual(
    {
      checked: before.checked,
      complete: before.complete,
      incomplete: before.incomplete,
      reviewReady: before.reviewReady,
      publishReady: before.publishReady,
      stale: before.stale,
      invalid: before.invalid,
    },
    {
      checked: 4,
      complete: 2,
      incomplete: 2,
      reviewReady: 2,
      publishReady: 1,
      stale: 0,
      invalid: 0,
    },
  );
  assert.deepEqual(before.reasonCounts, {
    stale: { "source-drift": 0, "already-applied": 0 },
    invalid: { "artifact-integrity": 0, "invalid-project-name": 0, "missing-handoff-title": 0 },
    incomplete: { "missing-patch": 1, "missing-handoff": 1 },
  });
  assert.equal(before.totalChecked, 4);
  assert.deepEqual(before.filters, { status: null, reason: null, publishReadyAfterApply: null });
  assert.deepEqual(before.pagination, {
    limit: null,
    cursor: null,
    nextCursor: null,
    hasMore: false,
  });

  const firstPage = await client.call("list_staged_lab_card_patches", { limit: 2 });
  assert.equal(firstPage.totalChecked, 4);
  assert.equal(firstPage.checked, 4);
  assert.equal(firstPage.returned, 2);
  assert.equal(firstPage.complete, 2);
  assert.equal(firstPage.incomplete, 2);
  assert.deepEqual(firstPage.items.map((item) => item.slug), ["alpha-orphan", "beta-fixture"]);
  assert.deepEqual(firstPage.pagination, {
    limit: 2,
    cursor: null,
    nextCursor: "beta-fixture",
    hasMore: true,
  });
  assert.ok(firstPage.items.every((item) => !("reviewToken" in item)));

  const reviewReport = await client.call("create_staged_lab_card_review_report", {
    status: "incomplete",
    limit: 1,
  });
  assert.equal(reviewReport.format, "markdown");
  assert.equal(reviewReport.sourceFilesChanged, false);
  assert.equal(reviewReport.totalChecked, 4);
  assert.equal(reviewReport.checked, 2);
  assert.equal(reviewReport.returned, 1);
  assert.deepEqual(reviewReport.filters, {
    status: "incomplete",
    reason: null,
    publishReadyAfterApply: null,
  });
  assert.deepEqual(reviewReport.pagination, {
    limit: 1,
    cursor: null,
    nextCursor: "alpha-orphan",
    hasMore: true,
  });
  assert.match(reviewReport.markdown, /^# Staged Lab card review report/m);
  assert.match(reviewReport.markdown, /### alpha-orphan/);
  assert.match(reviewReport.markdown, /`missing-handoff`/);
  assert.match(reviewReport.markdown, /Next cursor: `alpha-orphan`/);
  assert.doesNotMatch(reviewReport.markdown, /reviewToken|[a-f0-9]{64}/);
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);

  const secondPage = await client.call("list_staged_lab_card_patches", {
    limit: 2,
    cursor: firstPage.pagination.nextCursor,
  });
  assert.equal(secondPage.checked, 4);
  assert.equal(secondPage.returned, 2);
  assert.deepEqual(secondPage.items.map((item) => item.slug), ["gamma-orphan", "zulu-fixture"]);
  assert.deepEqual(secondPage.pagination, {
    limit: 2,
    cursor: "beta-fixture",
    nextCursor: null,
    hasMore: false,
  });

  const afterLastPage = await client.call("list_staged_lab_card_patches", {
    limit: 2,
    cursor: "zulu-fixture",
  });
  assert.equal(afterLastPage.checked, 4);
  assert.equal(afterLastPage.returned, 0);
  assert.deepEqual(afterLastPage.items, []);
  assert.equal(afterLastPage.pagination.hasMore, false);
  assert.match(afterLastPage.ownerNextStep, /after this cursor/);

  const readyOnly = await client.call("list_staged_lab_card_patches", { status: "ready" });
  assert.equal(readyOnly.totalChecked, 4);
  assert.equal(readyOnly.checked, 2);
  assert.equal(readyOnly.returned, 2);
  assert.deepEqual(readyOnly.filters, {
    status: "ready",
    reason: null,
    publishReadyAfterApply: null,
  });
  assert.deepEqual(readyOnly.items.map((item) => item.slug), ["beta-fixture", "zulu-fixture"]);
  assert.ok(readyOnly.items.every((item) => item.status === "ready" && !("reviewToken" in item)));

  const missingPatchOnly = await client.call("list_staged_lab_card_patches", { reason: "missing-patch" });
  assert.equal(missingPatchOnly.totalChecked, 4);
  assert.equal(missingPatchOnly.checked, 1);
  assert.equal(missingPatchOnly.returned, 1);
  assert.deepEqual(missingPatchOnly.filters, {
    status: null,
    reason: "missing-patch",
    publishReadyAfterApply: null,
  });
  assert.deepEqual(missingPatchOnly.items.map((item) => item.slug), ["gamma-orphan"]);
  assert.equal(missingPatchOnly.reasonCounts.incomplete["missing-patch"], 1);

  const combined = await client.call("list_staged_lab_card_patches", {
    status: "incomplete",
    reason: "missing-handoff",
  });
  assert.equal(combined.checked, 1);
  assert.equal(combined.returned, 1);
  assert.deepEqual(combined.items.map((item) => item.slug), ["alpha-orphan"]);

  const emptyIntersection = await client.call("list_staged_lab_card_patches", {
    status: "ready",
    reason: "missing-handoff",
  });
  assert.equal(emptyIntersection.totalChecked, 4);
  assert.equal(emptyIntersection.checked, 0);
  assert.deepEqual(emptyIntersection.items, []);
  assert.match(emptyIntersection.ownerNextStep, /No staged artifacts match/);

  const publishReadyOnly = await client.call("list_staged_lab_card_patches", {
    publishReadyAfterApply: true,
  });
  assert.equal(publishReadyOnly.totalChecked, 4);
  assert.equal(publishReadyOnly.checked, 1);
  assert.equal(publishReadyOnly.publishReady, 1);
  assert.deepEqual(publishReadyOnly.filters, {
    status: null,
    reason: null,
    publishReadyAfterApply: true,
  });
  assert.deepEqual(publishReadyOnly.items.map((item) => item.slug), ["beta-fixture"]);
  assert.ok(publishReadyOnly.items.every((item) =>
    item.publishReadyAfterApply === true && !("reviewToken" in item)
  ));

  const nextPublish = await client.call("select_next_staged_lab_card_publish", {});
  assert.equal(nextPublish.selectionStatus, "ready");
  assert.equal(nextPublish.sourceFilesChanged, false);
  assert.equal(nextPublish.totalChecked, 4);
  assert.equal(nextPublish.publishReadyQueued, 1);
  assert.equal(nextPublish.selected.slug, "beta-fixture");
  assert.equal(nextPublish.rehearsal.rehearsalStatus, "ready");
  assert.equal(nextPublish.rehearsal.projectName, "Beta Fixture");
  assert.equal(nextPublish.rehearsal.reviewTokenIssued, false);
  assert.equal(nextPublish.reviewTokenIssued, false);
  assert.doesNotMatch(JSON.stringify(nextPublish), /reviewToken\"\s*:/);
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);

  const publishPacket = await client.call("create_next_staged_lab_card_publish_packet", {});
  assert.equal(publishPacket.format, "markdown");
  assert.equal(publishPacket.selectionStatus, "ready");
  assert.equal(publishPacket.sourceFilesChanged, false);
  assert.equal(publishPacket.totalChecked, 4);
  assert.equal(publishPacket.publishReadyQueued, 1);
  assert.equal(publishPacket.selected.slug, "beta-fixture");
  assert.equal(publishPacket.allReviewFilesExist, true);
  assert.deepEqual(publishPacket.reviewFiles.map(({ type, exists }) => ({ type, exists })), [
    { type: "patch", exists: true },
    { type: "handoff", exists: true },
    { type: "lab-page", exists: true },
    { type: "route", exists: true },
    { type: "screenshot", exists: true },
    { type: "icon-definition", exists: true },
  ]);
  for (const reviewFile of publishPacket.reviewFiles) {
    await fs.access(path.join(repoRoot, reviewFile.file));
  }
  assert.equal(publishPacket.reviewTokenIssued, false);
  assert.match(publishPacket.markdown, /## Selected card/);
  assert.match(publishPacket.markdown, /\*\*Beta Fixture\*\*/);
  assert.match(publishPacket.markdown, /## Current readiness/);
  assert.match(publishPacket.markdown, /## Files for review/);
  assert.match(publishPacket.markdown, /beta-fixture-lab-card\.patch/);
  assert.match(publishPacket.markdown, /beta-fixture-lab-card\.md/);
  assert.match(publishPacket.markdown, /app\/lab\/page\.tsx/);
  assert.match(publishPacket.markdown, /app\/components\/LabThumbnails\.tsx/);
  assert.match(publishPacket.markdown, /Project route: `app\/tools\/beta-fixture\/page\.tsx` — Verified/);
  assert.match(publishPacket.markdown, /Screenshot asset: `public\/projects\/beta-fixture\.png` — Verified/);
  assert.match(publishPacket.markdown, /## Owner approval checklist/);
  assert.match(publishPacket.markdown, /validate_staged_lab_card_patch/);
  assert.match(publishPacket.markdown, /apply_staged_lab_card_patch/);
  assert.match(publishPacket.markdown, /cd portfolio-publisher-mcp && npm run smoke/);
  assert.doesNotMatch(publishPacket.markdown, /reviewToken|[a-f0-9]{64}/);
  assert.doesNotMatch(JSON.stringify(publishPacket), /reviewToken\"\s*:/);
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);

  const notPublishReady = await client.call("list_staged_lab_card_patches", {
    publishReadyAfterApply: false,
  });
  assert.equal(notPublishReady.checked, 3);
  assert.equal(notPublishReady.publishReady, 0);
  assert.deepEqual(notPublishReady.items.map((item) => item.slug), [
    "alpha-orphan",
    "gamma-orphan",
    "zulu-fixture",
  ]);

  const needsPrepOnly = await client.call("list_staged_lab_card_patches", {
    status: "ready",
    publishReadyAfterApply: false,
  });
  assert.equal(needsPrepOnly.checked, 1);
  assert.equal(needsPrepOnly.publishReady, 0);
  assert.deepEqual(needsPrepOnly.items.map((item) => item.slug), ["zulu-fixture"]);

  const publishReadyReport = await client.call("create_staged_lab_card_review_report", {
    publishReadyAfterApply: true,
  });
  assert.equal(publishReadyReport.checked, 1);
  assert.deepEqual(publishReadyReport.filters, {
    status: null,
    reason: null,
    publishReadyAfterApply: true,
  });
  assert.match(publishReadyReport.markdown, /publish ready after apply `true`/);
  assert.match(publishReadyReport.markdown, /### Beta Fixture/);
  assert.doesNotMatch(publishReadyReport.markdown, /reviewToken|[a-f0-9]{64}/);
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);

  const alphaOrphan = before.items[0];
  assert.equal(alphaOrphan.status, "incomplete");
  assert.equal(alphaOrphan.incompleteReason, "missing-handoff");
  assert.equal(alphaOrphan.staleReason, null);
  assert.equal(alphaOrphan.invalidReason, null);
  assert.equal(alphaOrphan.patchFile?.endsWith("alpha-orphan-lab-card.patch"), true);
  assert.equal(alphaOrphan.handoffFile, null);
  assert.ok(alphaOrphan.issues.some((issue) => issue.includes("Markdown handoff")));
  assert.equal(
    alphaOrphan.ownerNextStep,
    "Discard the incomplete artifact or stage this Lab card patch again.",
  );

  const beta = before.items[1];
  assert.equal(beta.reviewReady, true);
  assert.equal(beta.publishReadyAfterApply, true);
  assert.equal(beta.handoffPublishReadyAfterApply, false);
  assert.deepEqual(beta.readinessBlockers, []);
  assert.equal(
    beta.ownerNextStep,
    "Review this currently publish-ready handoff and patch before controlled apply.",
  );

  const zuluBefore = before.items[3];
  assert.equal(zuluBefore.reviewReady, true);
  assert.equal(zuluBefore.publishReadyAfterApply, false);
  assert.equal(zuluBefore.handoffPublishReadyAfterApply, false);
  assert.ok(zuluBefore.readinessBlockers.some((blocker) => blocker.includes("Screenshot file not found")));
  assert.equal(
    zuluBefore.ownerNextStep,
    "Complete the listed live readiness blockers, then review and validate this staged patch before controlled apply.",
  );
  assert.equal(
    before.ownerNextStep,
    "Review currently publish-ready items first; complete live readiness blockers, restage stale or invalid items, and discard incomplete artifacts.",
  );

  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "zulu-fixture.png"),
    TEST_PNG,
  );
  const after = await client.call("list_staged_lab_card_patches", {});
  const zuluAfter = after.items.find((item) => item.slug === "zulu-fixture");
  assert.equal(await fs.readFile(labPage, "utf8"), originalSource);
  assert.ok(after.items.every((item) => !("reviewToken" in item)));
  assert.equal(after.publishReady, 2);
  assert.equal(zuluAfter.publishReadyAfterApply, true);
  assert.equal(zuluAfter.handoffPublishReadyAfterApply, false);
  assert.deepEqual(zuluAfter.readinessBlockers, []);
});

test("staged inventory classifies stale and invalid complete pairs", async (t) => {
  const { repoRoot, client } = await createFixtureClient(t);

  const invalidProjectName = "Invalid Inventory Fixture";
  const invalidStage = await client.call("stage_lab_card_patch_artifact", {
    name: invalidProjectName,
    tagline: "Will be changed after staging",
    url: "https://example.com/invalid-inventory-fixture",
    image: "/projects/invalid-inventory-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  const invalidPatchPath = path.join(repoRoot, invalidStage.patchFile);
  const invalidPatch = await fs.readFile(invalidPatchPath, "utf8");
  await fs.writeFile(
    invalidPatchPath,
    invalidPatch.replace("Will be changed after staging", "Unexpected altered copy"),
    "utf8",
  );

  const staleProjectName = "Stale Inventory Fixture";
  await client.call("stage_lab_card_patch_artifact", {
    name: staleProjectName,
    tagline: "Will already be present in the Lab",
    url: "https://example.com/stale-inventory-fixture",
    image: "/projects/stale-inventory-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  await fs.writeFile(
    path.join(repoRoot, "public", "projects", "stale-inventory-fixture.png"),
    TEST_PNG,
  );
  const staleValidation = await client.call("validate_staged_lab_card_patch", {
    projectName: staleProjectName,
  });
  const applied = await client.call("apply_staged_lab_card_patch", {
    projectName: staleProjectName,
    reviewToken: staleValidation.reviewToken,
    confirm: true,
  });
  assert.equal(applied.status, "applied");

  const inventory = await client.call("list_staged_lab_card_patches", {});
  assert.deepEqual(
    {
      checked: inventory.checked,
      complete: inventory.complete,
      incomplete: inventory.incomplete,
      reviewReady: inventory.reviewReady,
      publishReady: inventory.publishReady,
      stale: inventory.stale,
      invalid: inventory.invalid,
    },
    {
      checked: 2,
      complete: 2,
      incomplete: 0,
      reviewReady: 0,
      publishReady: 0,
      stale: 1,
      invalid: 1,
    },
  );
  assert.deepEqual(inventory.reasonCounts, {
    stale: { "source-drift": 0, "already-applied": 1 },
    invalid: { "artifact-integrity": 1, "invalid-project-name": 0, "missing-handoff-title": 0 },
    incomplete: { "missing-patch": 0, "missing-handoff": 0 },
  });
  assert.ok(inventory.items.every((item) => !("reviewToken" in item)));

  const staleOnly = await client.call("list_staged_lab_card_patches", { status: "stale" });
  assert.equal(staleOnly.totalChecked, 2);
  assert.equal(staleOnly.checked, 1);
  assert.deepEqual(staleOnly.items.map((item) => item.projectName), [staleProjectName]);
  assert.equal(staleOnly.reasonCounts.stale["already-applied"], 1);

  const integrityOnly = await client.call("list_staged_lab_card_patches", { reason: "artifact-integrity" });
  assert.equal(integrityOnly.checked, 1);
  assert.deepEqual(integrityOnly.items.map((item) => item.projectName), [invalidProjectName]);
  assert.equal(integrityOnly.invalid, 1);

  const invalid = inventory.items.find((item) => item.projectName === invalidProjectName);
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.staleReason, null);
  assert.equal(invalid.invalidReason, "artifact-integrity");
  assert.equal(invalid.incompleteReason, null);
  assert.equal(invalid.reviewReady, false);
  assert.equal(invalid.publishReadyAfterApply, false);
  assert.ok(invalid.issues.some((issue) => issue.includes("does not exactly match")));
  assert.equal(
    invalid.ownerNextStep,
    "Stage a fresh Lab card patch, then validate it again before review.",
  );

  const stale = inventory.items.find((item) => item.projectName === staleProjectName);
  assert.equal(stale.status, "stale");
  assert.equal(stale.staleReason, "already-applied");
  assert.equal(stale.invalidReason, null);
  assert.equal(stale.incompleteReason, null);
  assert.equal(stale.reviewReady, false);
  assert.equal(stale.publishReadyAfterApply, false);
  assert.deepEqual(stale.issues, []);
  assert.ok(stale.warnings.some((warning) => warning.includes("already present")));
  assert.equal(
    stale.ownerNextStep,
    "Confirm whether the Lab card was already applied; otherwise stage a fresh patch.",
  );
  assert.equal(
    inventory.ownerNextStep,
    "Review currently publish-ready items first; complete live readiness blockers, restage stale or invalid items, and discard incomplete artifacts.",
  );
});

test("staged inventory distinguishes source drift from malformed handoffs", async (t) => {
  const { repoRoot, labPage, client } = await createFixtureClient(t);
  const generatedDir = path.join(repoRoot, "portfolio-publisher-mcp", "generated");

  const driftedProjectName = "Source Drift Fixture";
  await client.call("stage_lab_card_patch_artifact", {
    name: driftedProjectName,
    tagline: "Will become stale after unrelated source movement",
    url: "https://example.com/source-drift-fixture",
    image: "/projects/source-drift-fixture.png",
    icon: "FixtureIcon",
    allowNeedsPrep: true,
  });
  const source = await fs.readFile(labPage, "utf8");
  await fs.writeFile(labPage, `// unrelated source movement\n${source}`, "utf8");

  await Promise.all([
    fs.writeFile(path.join(generatedDir, "malformed-fixture-lab-card.patch"), "not a patch\n", "utf8"),
    fs.writeFile(path.join(generatedDir, "malformed-fixture-lab-card.md"), "# Missing staged title\n", "utf8"),
  ]);

  const inventory = await client.call("list_staged_lab_card_patches", {});
  assert.deepEqual(
    {
      checked: inventory.checked,
      complete: inventory.complete,
      incomplete: inventory.incomplete,
      reviewReady: inventory.reviewReady,
      publishReady: inventory.publishReady,
      stale: inventory.stale,
      invalid: inventory.invalid,
    },
    {
      checked: 2,
      complete: 2,
      incomplete: 0,
      reviewReady: 0,
      publishReady: 0,
      stale: 1,
      invalid: 1,
    },
  );
  assert.deepEqual(inventory.reasonCounts, {
    stale: { "source-drift": 1, "already-applied": 0 },
    invalid: { "artifact-integrity": 0, "invalid-project-name": 0, "missing-handoff-title": 1 },
    incomplete: { "missing-patch": 0, "missing-handoff": 0 },
  });
  assert.ok(inventory.items.every((item) => !("reviewToken" in item)));

  const drifted = inventory.items.find((item) => item.projectName === driftedProjectName);
  assert.equal(drifted.status, "stale");
  assert.equal(drifted.staleReason, "source-drift");
  assert.equal(drifted.invalidReason, null);
  assert.equal(drifted.incompleteReason, null);
  assert.equal(drifted.reviewReady, false);
  assert.equal(drifted.publishReadyAfterApply, false);
  assert.ok(drifted.issues.some((issue) => issue.includes("no longer matches")));
  assert.equal(
    drifted.ownerNextStep,
    "Confirm whether the Lab card was already applied; otherwise stage a fresh patch.",
  );

  const malformed = inventory.items.find((item) => item.slug === "malformed-fixture");
  assert.equal(malformed.projectName, null);
  assert.equal(malformed.status, "invalid");
  assert.equal(malformed.staleReason, null);
  assert.equal(malformed.invalidReason, "missing-handoff-title");
  assert.equal(malformed.incompleteReason, null);
  assert.equal(malformed.reviewReady, false);
  assert.equal(malformed.publishReadyAfterApply, false);
  assert.deepEqual(malformed.issues, ["Handoff is missing the staged project title."]);
  assert.equal(malformed.ownerNextStep, "Stage a fresh Lab card patch before review.");
});
