import pc from "picocolors";

export function info(message: string): void {
  console.log(`${pc.cyan("›")} ${message}`);
}

export function success(message: string): void {
  console.log(`${pc.green("✔")} ${message}`);
}

export function warn(message: string): void {
  console.log(`${pc.yellow("!")} ${message}`);
}

export function error(message: string): void {
  console.error(`${pc.red("✖")} ${message}`);
}

export function dim(message: string): void {
  console.log(pc.dim(message));
}

export function heading(message: string): void {
  console.log(`\n${pc.bold(message)}`);
}

export function bullet(message: string): void {
  console.log(`  ${pc.dim("•")} ${message}`);
}

export function isInteractive(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env.CI && process.env.RAW_NO_PROMPTS !== "1";
}

export function formatPath(filePath: string): string {
  return pc.cyan(filePath);
}
