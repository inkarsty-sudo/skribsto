/**
 * Minimal declarations for the two Node builtins the dictionary tests use.
 * The project intentionally has no @types/node (browser-only globals);
 * this keeps `tsc --noEmit` strict without pulling Node's global types
 * into the app's type space.
 */
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
