import { createTwoFilesPatch } from "diff";
import pc from "picocolors";
import type { FileChange, Plan } from "../domain/plan.js";

export function printPlan(plan: Plan, options: { showDiff?: boolean } = {}): void {
  const creates = plan.files.filter((file) => file.action === "create");
  const updates = plan.files.filter((file) => file.action === "update");
  const deletes = plan.files.filter((file) => file.action === "delete");

  console.log(pc.bold("\nPlan"));
  for (const file of creates) console.log(`  ${pc.green("+")} ${file.path}`);
  for (const file of updates) console.log(`  ${pc.yellow("~")} ${file.path}`);
  for (const file of deletes) console.log(`  ${pc.red("-")} ${file.path}`);

  if (plan.commands.length > 0) {
    console.log(pc.bold("\nCommands"));
    for (const step of plan.commands) {
      console.log(`  ${pc.dim("$")} ${step.command} ${step.args.join(" ")}`);
    }
  }

  for (const warning of plan.warnings) {
    console.log(`${pc.yellow("!")} ${warning.message}`);
  }

  if (options.showDiff) {
    for (const file of plan.files) {
      if (file.action === "delete" || file.content === undefined) continue;
      const patch = createTwoFilesPatch(
        file.action === "create" ? "/dev/null" : `a/${file.path}`,
        `b/${file.path}`,
        "",
        file.content,
        "",
        "",
        { context: 2 },
      );
      if (patch.trim()) console.log(`\n${pc.dim(patch.trimEnd())}`);
    }
  }
}

export function summarizeChanges(files: FileChange[]): string {
  const counts = { create: 0, update: 0, delete: 0 };
  for (const file of files) counts[file.action] += 1;
  return `${counts.create} created, ${counts.update} updated, ${counts.delete} deleted`;
}
