import path from "node:path";
import { confirm, intro, isCancel, outro, select, text } from "@clack/prompts";
import { Command } from "commander";
import { planAddCapabilities } from "../../application/add-capability.js";
import { parseAiRequestSmart } from "../../application/ai.js";
import { buildContext } from "../../application/context.js";
import { planCreateProject } from "../../application/create-project.js";
import { diffProject } from "../../application/diff.js";
import { fixDoctor, runDoctor } from "../../application/doctor.js";
import { planGenerateResource } from "../../application/generate-resource.js";
import { detectFromPackageJson, planInitProject } from "../../application/init-project.js";
import { inspectProject } from "../../application/inspect.js";
import { planMigrate } from "../../application/migrate.js";
import { planRemoveCapabilities } from "../../application/remove-capability.js";
import { buildRules, type RulesTarget } from "../../application/rules.js";
import { planUpgradeProject } from "../../application/upgrade.js";
import { verifyProject } from "../../application/verify.js";
import {
  BACKEND_STACKS,
  DATABASES,
  describeBlueprint,
  FRONTEND_STACKS,
  normalizeBlueprint,
  ORMS,
  PACKAGE_MANAGERS,
  PRESETS,
  type Preset,
} from "../../domain/blueprint.js";
import { CAPABILITIES, resolveCapabilities } from "../../domain/capabilities.js";
import { parseFields } from "../../domain/fields.js";
import { toKebab } from "../../domain/naming.js";
import type { Plan } from "../../domain/plan.js";
import { applyPlan, isEmptyDirectory } from "../../infrastructure/files.js";
import {
  readManifest,
  removeGenerated,
  updateGenerated,
} from "../../infrastructure/manifest-store.js";
import {
  bullet,
  dim,
  error,
  heading,
  info,
  isInteractive,
  success,
  warn,
} from "../../infrastructure/output.js";
import { readPackageJson } from "../../infrastructure/package-json.js";
import {
  detectPackageManager,
  initGit,
  installCommand,
  runCommand,
} from "../../infrastructure/package-manager.js";
import { printPlan } from "../../infrastructure/plan-printer.js";
import { VERSION } from "../../version.js";
import { startMcpServer } from "../mcp/server.js";

export async function runCli(argv: string[]): Promise<void> {
  const program = new Command();
  program
    .name("raw")
    .description("The project compiler for the Raw ecosystem")
    .version(VERSION)
    .option("--json", "Print machine-readable JSON")
    .option("--dry-run", "Show the plan without writing files")
    .option("--force", "Overwrite conflicting files")
    .option("--yes", "Skip confirmation prompts");

  registerCreate(program);
  registerInit(program);
  registerAdd(program);
  registerRemove(program);
  registerGenerate(program);
  registerLifecycle(program);
  registerAi(program);

  await program.parseAsync(argv);
}

function registerCreate(program: Command): void {
  program
    .command("create [name]")
    .description("Create a new project (use ./ to scaffold into the current directory)")
    .option("--preset <preset>", `Preset: ${PRESETS.join(", ")}`, "api")
    .option("--stack <stack>", "Backend or frontend stack")
    .option("--api <stack>", `Backend stack: ${BACKEND_STACKS.join(", ")}`)
    .option("--web <stack>", `Frontend stack: ${FRONTEND_STACKS.join(", ")}`)
    .option("--db <database>", `Database: ${DATABASES.join(", ")}`)
    .option("--orm <orm>", `ORM: ${ORMS.join(", ")}`)
    .option("--language <language>", "Source language: ts or js", "ts")
    .option("--auth <provider>", "Auth: rawlib, none")
    .option("--ui <kit>", "UI kit: tailwind, shadcn, none")
    .option("--pm <manager>", `Package manager: ${PACKAGE_MANAGERS.join(", ")}`)
    .option("--capabilities <list>", "Comma-separated capabilities")
    .option("--no-git", "Skip git initialization")
    .option("--no-install", "Skip dependency installation")
    .option("--offline", "Use the package manager's offline mode")
    .action(async (name: string | undefined, _options, command: Command) => {
      const opts = command.optsWithGlobals();
      await handleCreate(name, opts);
    });
}

async function handleCreate(
  rawName: string | undefined,
  opts: Record<string, unknown>,
): Promise<void> {
  let requestedName = rawName;
  let preset = (opts.preset as Preset | undefined) ?? "api";

  if (!requestedName) {
    if (!isInteractive() || opts.yes) {
      throw new Error(
        "Project name is required. Example: raw create my-api --preset api (or raw create ./)",
      );
    }
    intro("raw create");
    const answer = await text({ message: "Project name", placeholder: "my-app or ./" });
    if (isCancel(answer)) {
      outro("Cancelled");
      return;
    }
    requestedName = String(answer);
    const picked = await select({
      message: "Preset",
      options: PRESETS.map((value) => ({ value, label: value })),
      initialValue: preset,
    });
    if (isCancel(picked)) {
      outro("Cancelled");
      return;
    }
    preset = picked as Preset;
  }

  const target = resolveCreateTarget(process.cwd(), requestedName);
  const name = toKebab(target.name);
  if (!name) {
    throw new Error(
      `Could not derive a project name from "${requestedName}". Use a name like my-app or run inside a named directory.`,
    );
  }

  const blueprint = normalizeBlueprint({
    preset,
    stack: opts.stack as never,
    apiStack: opts.api as never,
    webStack: opts.web as never,
    database: opts.db as never,
    orm: opts.orm as never,
    auth: opts.auth as never,
    ui: opts.ui as never,
    language: opts.language as never,
    packageManager: opts.pm as never,
  });

  const requested = String(opts.capabilities ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const resolved = resolveCapabilities(requested, blueprint);

  const directory = target.directory;
  if (!opts.dryRun && !(await isEmptyDirectory(directory))) {
    if (!opts.force) {
      throw new Error(
        `${directory} is not empty. Choose another name or pass --force to overwrite generated files.`,
      );
    }
  }

  const plan = planCreateProject({
    name,
    directory,
    blueprint,
    capabilities: resolved.capabilities,
    version: VERSION,
  });
  for (const warning of resolved.warnings) {
    plan.warnings.push({ code: "CAPABILITY_WARNING", message: warning });
  }

  await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
  if (opts.dryRun) return;

  if (!opts.json) {
    success(`Created ${name} (${describeBlueprint(blueprint)})`);
  }

  if (opts.git !== false) {
    const initialized = await initGit(directory);
    if (initialized && !opts.json) bullet("Initialized a git repository");
  }

  if (opts.install !== false) {
    const install = installCommand(blueprint.packageManager, Boolean(opts.offline));
    if (!opts.json) info(`Installing dependencies with ${blueprint.packageManager}...`);
    const result = await runCommand(install.command, install.args, {
      cwd: directory,
      stdio: opts.json ? "pipe" : "inherit",
      optional: true,
    });
    if (!result.ok) {
      warn(
        `Dependency install failed. Run \`${install.command} install\` in ${directory} manually.`,
      );
    }
  }

  if (!opts.json) {
    const multi = blueprint.preset !== "api" && blueprint.preset !== "web";
    const envRoot = multi ? "apps/api/" : "";
    heading("Next steps");
    if (!target.inPlace) bullet(`cd ${name}`);
    if (opts.install === false) bullet(`${blueprint.packageManager} install`);
    if (blueprint.apiStack && blueprint.database !== "none") {
      bullet(`cp ${envRoot}.env.example ${envRoot}.env`);
    }
    bullet("npm run dev");
    bullet("raw doctor");
  }
}

function resolveCreateTarget(
  cwd: string,
  input: string,
): { name: string; directory: string; inPlace: boolean } {
  const trimmed = input.trim();
  if (trimmed === "." || trimmed === "./" || trimmed === ".\\") {
    return { name: path.basename(cwd) || "app", directory: cwd, inPlace: true };
  }

  const looksLikePath = trimmed.includes("/") || trimmed.includes("\\") || path.isAbsolute(trimmed);
  if (looksLikePath) {
    const directory = path.resolve(cwd, trimmed);
    return {
      name: path.basename(directory) || "app",
      directory,
      inPlace: directory === cwd,
    };
  }

  return { name: trimmed, directory: path.resolve(cwd, trimmed), inPlace: false };
}

function registerInit(program: Command): void {
  program
    .command("init")
    .description("Add Raw metadata to an existing project, or scaffold an empty directory")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const directory = process.cwd();
      const plan = await planInitProject({ directory, version: VERSION });
      await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
      if (opts.dryRun || opts.json) return;
      success("Raw metadata is ready");
      const manifest = await readManifest(directory);
      if (manifest) bullet(`Detected ${describeBlueprint(manifest.blueprint)}`);
      bullet("Next: raw doctor");
    });
}

function registerAdd(program: Command): void {
  program
    .command("add <capabilities...>")
    .description("Add capabilities to the current project")
    .action(async (capabilities: string[], _options, command: Command) => {
      const opts = command.optsWithGlobals();
      const plan = await planAddCapabilities({ directory: process.cwd(), ids: capabilities });
      await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
      if (opts.dryRun || opts.json) return;
      success(`Added: ${capabilities.join(", ")}`);
      bullet("Run `npm install` if dependencies changed");
    });
}

function registerRemove(program: Command): void {
  program
    .command("remove <capabilities...>")
    .description("Remove capabilities and their generated files")
    .action(async (capabilities: string[], _options, command: Command) => {
      const opts = command.optsWithGlobals();
      const plan = await planRemoveCapabilities({
        directory: process.cwd(),
        ids: capabilities,
      });
      await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
      if (opts.dryRun || opts.json) return;
      success(`Removed: ${capabilities.join(", ")}`);
    });
}

function registerGenerate(program: Command): void {
  const generate = program
    .command("generate")
    .alias("g")
    .description("Generate code inside the current project");

  generate
    .command("resource <name>")
    .description("Generate a full clean-architecture resource")
    .option("--fields <fields>", 'Fields: "title:string, body:text, published:boolean"')
    .option("--ui", "Also generate frontend files")
    .option("--tests", "Also generate a route test")
    .action(async (name: string, _options, command: Command) => {
      const opts = command.optsWithGlobals();
      const plan = await planGenerateResource({
        directory: process.cwd(),
        name,
        fields: parseFields(opts.fields as string | undefined),
        withUi: Boolean(opts.ui),
        withTests: Boolean(opts.tests),
        force: Boolean(opts.force),
      });
      await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
      if (opts.dryRun || opts.json) return;
      success(`Generated resource: ${name}`);
    });

  generate
    .command("rules")
    .description("Generate agent rules for the current project")
    .option("--target <list>", "agents, claude, cursor, copilot", "agents")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const manifest = await readManifest(process.cwd());
      if (!manifest) throw new Error("No Raw project found. Run `raw init` first.");
      const targets = String(opts.target ?? "agents")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean) as RulesTarget[];
      const files = buildRules(manifest, targets);
      const plan: Plan = {
        root: process.cwd(),
        files: Object.entries(files).map(([filePath, content]) => ({
          path: filePath,
          action: "create" as const,
          content,
        })),
        commands: [],
        warnings: [],
      };
      await runPlan(plan, opts, {});
      if (opts.dryRun || opts.json) return;
      success(`Generated rules: ${targets.join(", ")}`);
    });
}

function registerLifecycle(program: Command): void {
  program
    .command("doctor")
    .description("Check the project for drift, missing files, and configuration problems")
    .option("--fix", "Apply safe fixes")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const report = await runDoctor(process.cwd());
      if (opts.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        for (const check of report.checks) {
          const label = check.status === "ok" ? "ok" : check.status === "warn" ? "warn" : "error";
          const line = `[${label}] ${check.message}`;
          if (check.status === "ok") success(line);
          else if (check.status === "warn") warn(line);
          else error(line);
          if (check.fix && check.status !== "ok") dim(`       ${check.fix}`);
        }
        console.log(
          `\n${report.summary.ok} ok, ${report.summary.warn} warnings, ${report.summary.error} errors`,
        );
      }

      if (opts.fix) {
        const fixes = await fixDoctor(process.cwd());
        if (opts.json) console.log(JSON.stringify({ fixes }, null, 2));
        else for (const fix of fixes) success(fix);
      }

      if (report.summary.error > 0) process.exitCode = 1;
    });

  program
    .command("diff")
    .description("Show drift between generated files and the manifest")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const entries = await diffProject(process.cwd());
      if (opts.json) {
        console.log(JSON.stringify(entries, null, 2));
        return;
      }
      const changed = entries.filter((entry) => entry.status !== "unchanged");
      if (changed.length === 0) {
        success("No drift detected");
        return;
      }
      for (const entry of changed) {
        const symbol = entry.status === "missing" ? "-" : "~";
        console.log(`  ${symbol} ${entry.path} (${entry.status})`);
      }
    });

  program
    .command("inspect")
    .description("Inspect the project blueprint, routes, and architecture layers")
    .option("--json", "Print JSON")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const inspection = await inspectProject(process.cwd());
      if (opts.json) {
        console.log(JSON.stringify(inspection, null, 2));
        return;
      }
      heading(inspection.name);
      bullet(`Package manager: ${inspection.packageManager}`);
      bullet(`Capabilities: ${inspection.capabilities.join(", ") || "none"}`);
      bullet(`Resources: ${inspection.resources.join(", ") || "none"}`);
      heading("Layers");
      for (const [layer, present] of Object.entries(inspection.layers)) {
        bullet(`${layer}: ${present ? "present" : "missing"}`);
      }
      heading("Routes");
      if (inspection.routes.length === 0) bullet("none detected");
      for (const route of inspection.routes) {
        bullet(`${route.method} ${route.path}  ${route.file}`);
      }
    });

  program
    .command("verify")
    .description("Run lint, typecheck, tests, and build")
    .option("--only <list>", "Comma-separated scripts to run")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const only = opts.only
        ? String(opts.only)
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean)
        : undefined;
      const result = await verifyProject(process.cwd(), { only });
      if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        for (const step of result.steps) {
          if (step.skipped) dim(`skip ${step.script} (no script)`);
          else if (step.ok) success(step.script);
          else {
            error(step.script);
            if (step.output) console.error(step.output);
          }
        }
      }
      if (!result.ok) process.exitCode = 1;
    });

  program
    .command("migrate")
    .description("Migrate a v1 raunak project to Raw v2")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const result = await planMigrate({ directory: process.cwd(), version: VERSION });
      for (const line of result.report) info(line);
      await runPlan(result.plan, opts, { showDiff: Boolean(opts.dryRun) });
      if (opts.dryRun || opts.json) return;
      success("Migration metadata written");
      bullet("Review the migration warnings and run `npm install raw_lib@^2.2.4`");
    });

  program
    .command("upgrade")
    .description("Re-render generated files from the current templates")
    .option("--check", "Only report whether the project is outdated")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const result = await planUpgradeProject({ directory: process.cwd(), version: VERSION });

      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              current: (await readManifest(process.cwd()))?.templateVersion,
              latest: VERSION,
              outdated: result.outdated,
              changed: result.changed,
              warnings: result.warnings,
            },
            null,
            2,
          ),
        );
        return;
      }

      info(`Raw CLI: ${VERSION}`);
      if (!result.outdated && result.changed.length === 0) {
        success("Project is up to date");
        return;
      }
      if (result.outdated) warn("Project template version is outdated");
      if (opts.check) {
        for (const file of result.changed) bullet(file);
        return;
      }

      await runPlan(result.plan, opts, { showDiff: Boolean(opts.dryRun) });
      if (opts.dryRun) return;
      success("Upgrade plan applied");
      bullet("Run `raw doctor` and `npm test` to confirm the upgrade");
    });

  program
    .command("list")
    .description("List presets, stacks, and capabilities")
    .action(() => {
      heading("Presets");
      for (const preset of PRESETS) bullet(preset);
      heading("Backend stacks");
      for (const stack of BACKEND_STACKS) bullet(stack);
      heading("Frontend stacks");
      for (const stack of FRONTEND_STACKS) bullet(stack);
      heading("Capabilities");
      for (const capability of CAPABILITIES) bullet(`${capability.id} — ${capability.description}`);
    });

  program
    .command("info")
    .description("Show environment and detected project information")
    .action(async () => {
      heading("Environment");
      bullet(`raw ${VERSION}`);
      bullet(`node ${process.versions.node}`);
      bullet(`platform ${process.platform} ${process.arch}`);
      const manifest = await readManifest(process.cwd());
      if (manifest) {
        heading("Project");
        bullet(manifest.name);
        bullet(describeBlueprint(manifest.blueprint));
        bullet(`capabilities: ${manifest.capabilities.join(", ") || "none"}`);
      } else {
        const pkg = await readPackageJson(process.cwd());
        if (pkg) {
          const detected = detectFromPackageJson(pkg);
          heading("Detected project (no Raw manifest)");
          bullet(describeBlueprint(detected.blueprint));
          bullet("Run `raw init` to add Raw metadata");
        } else {
          bullet("No project detected in the current directory");
        }
      }
      const pm = await detectPackageManager(process.cwd());
      bullet(`package manager: ${pm ?? "unknown"}`);
    });

  program
    .command("context")
    .description("Build a compact project context for an LLM")
    .option("--budget <tokens>", "Approximate token budget", "8000")
    .option("--format <format>", "md or json", "md")
    .action(async (_options, command: Command) => {
      const opts = command.optsWithGlobals();
      const output = await buildContext(process.cwd(), {
        budget: Number(opts.budget ?? 8000),
        format: opts.format === "json" ? "json" : "md",
      });
      console.log(output);
    });

  program
    .command("mcp")
    .description("Run the Raw MCP server over stdio")
    .action(() => {
      startMcpServer(process.cwd());
    });
}

function registerAi(program: Command): void {
  program
    .command("ai <request...>")
    .description("Turn a natural-language request into a reviewable plan")
    .action(async (request: string[], _options, command: Command) => {
      const opts = command.optsWithGlobals();
      const textRequest = request.join(" ");
      const intent = await parseAiRequestSmart(textRequest);
      info(intent.reason);

      if (intent.kind === "explain") {
        const inspection = await inspectProject(process.cwd());
        const report = await runDoctor(process.cwd());
        heading("Architecture");
        for (const [layer, present] of Object.entries(inspection.layers)) {
          bullet(`${layer}: ${present ? "present" : "missing"}`);
        }
        heading("Diagnostics");
        for (const check of report.checks) {
          bullet(`[${check.status}] ${check.message}`);
        }
        return;
      }

      if (intent.kind === "unknown") {
        warn(intent.reason);
        return;
      }

      if (intent.kind === "add") {
        const plan = await planAddCapabilities({ directory: process.cwd(), ids: intent.ids });
        await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
        return;
      }

      const plan = await planGenerateResource({
        directory: process.cwd(),
        name: intent.name,
        fields: intent.fields,
        withUi: true,
        withTests: true,
      });
      await runPlan(plan, opts, { showDiff: Boolean(opts.dryRun) });
    });
}

async function runPlan(
  plan: Plan,
  opts: Record<string, unknown>,
  options: { showDiff?: boolean },
): Promise<void> {
  if (opts.json) {
    if (opts.dryRun) {
      console.log(JSON.stringify({ plan }, null, 2));
      return;
    }
    const result = await applyPlan(plan, { force: Boolean(opts.force) });
    if (result.written.length > 0) await updateGenerated(plan.root, result.written);
    if (result.deleted.length > 0) await removeGenerated(plan.root, result.deleted);
    console.log(JSON.stringify({ plan, result }, null, 2));
    if (result.conflicts.length > 0) process.exitCode = 1;
    return;
  }

  printPlan(plan, { showDiff: options.showDiff });

  if (opts.dryRun) return;

  if (!opts.yes && isInteractive() && plan.files.length > 0) {
    const answer = await confirm({ message: "Apply this plan?", initialValue: true });
    if (isCancel(answer) || !answer) {
      outro("Cancelled");
      return;
    }
  }

  const result = await applyPlan(plan, { force: Boolean(opts.force) });
  if (result.written.length > 0) await updateGenerated(plan.root, result.written);
  if (result.deleted.length > 0) await removeGenerated(plan.root, result.deleted);

  if (result.written.length > 0) success(`${result.written.length} file(s) written`);
  if (result.deleted.length > 0) success(`${result.deleted.length} file(s) deleted`);
  if (result.skipped.length > 0) dim(`${result.skipped.length} file(s) unchanged`);
  if (result.conflicts.length > 0) {
    for (const conflict of result.conflicts) warn(`${conflict.path}: ${conflict.reason}`);
    warn("Conflicts were skipped. Pass --force to overwrite.");
    process.exitCode = 1;
  }
}
