export type FileAction = "create" | "update" | "delete";

export type FileChange = {
  /** Path relative to the plan root. */
  path: string;
  action: FileAction;
  content?: string;
  /** Human-readable reason shown in dry-run output. */
  reason?: string;
};

export type CommandStep = {
  label: string;
  command: string;
  args: string[];
  cwd?: string;
  optional?: boolean;
};

export type PlanWarning = {
  code: string;
  message: string;
};

export type Plan = {
  root: string;
  files: FileChange[];
  commands: CommandStep[];
  warnings: PlanWarning[];
};

export type Conflict = {
  path: string;
  reason: string;
};

export function emptyPlan(root: string): Plan {
  return { root, files: [], commands: [], warnings: [] };
}

export function mergePlans(root: string, plans: Plan[]): Plan {
  const files = new Map<string, FileChange>();
  const commands: CommandStep[] = [];
  const warnings: PlanWarning[] = [];

  for (const plan of plans) {
    for (const file of plan.files) {
      files.set(file.path, file);
    }
    commands.push(...plan.commands);
    warnings.push(...plan.warnings);
  }

  return { root, files: [...files.values()], commands, warnings };
}
