import {execFileSync, spawnSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";

// Browser navigation and server actions do not appear in a spec's import graph.
// Include whole journeys here, even when a screen is reached through a link or redirect.
const specsByRoute: Record<string, readonly string[]> = {
  account: [
    "auth", "back-navigation", "borrowed-phone", "close-season", "draw-recovery", "getting-in",
    "helping-season", "intent-notifications", "key-preview-help", "largest-text", "link-fallback",
    "lists-boundaries", "lists-language-qa", "lists", "notification-install", "notifications",
    "nudges", "organizer-qa", "phones-face-id", "pin-policy", "recovery", "season", "used-key-notice",
  ],
  exchanges: [
    "back-navigation", "borrowed-phone", "budget-closed", "close-season", "closed-season-regressions",
    "draw-privacy", "draw-recovery", "draw-regressions", "draw-reveal-hold", "draw-screens", "draw",
    "helping-season", "intent-notifications", "largest-text", "lists-language-qa", "notifications",
    "nudges", "organizer-qa", "person-entry", "question-language", "remove-really-want", "reveal-fit",
    "season", "send-keys-exit",
  ],
  family: [
    "auth", "back-navigation", "budget-closed", "close-season", "closed-season-regressions",
    "draw-privacy", "draw-recovery", "draw-regressions", "draw-screens", "draw", "getting-changes",
    "helping-season", "key-preview-help", "largest-text", "link-fallback", "lists-boundaries",
    "lists-screens", "notifications", "nudges", "organizer-qa", "person-entry", "recovery",
    "season", "send-keys-exit",
  ],
  helping: ["borrowed-phone", "getting-in", "helping-season", "key-preview-help-boundaries", "recovery", "season"],
  lists: [
    "add-to-my-list", "back-navigation", "borrowed-phone", "budget-closed", "close-season", "closed-season-regressions",
    "draw-recovery", "draw-regressions", "getting-changes", "getting-in", "helping-season",
    "home-list-transitions", "instant-save", "intent-notifications", "largest-text", "link-fallback",
    "link-first", "list-exit-and-state", "list-recovery", "lists-boundaries", "lists-language-qa",
    "lists-screens", "lists", "notifications", "nudges", "organizer-qa", "person-entry",
    "remove-really-want", "season", "store-link-names",
  ],
  notifications: [
    "auth", "close-season", "closed-season-regressions", "getting-changes", "helping-season",
    "intent-notifications", "largest-text", "notification-install", "notifications",
    "nudges", "organizer-qa", "season", "used-key-notice",
  ],
  "install.webmanifest": ["notification-install", "home-list-transitions", "list-exit-and-state"],
  "dev/design": ["design", "dev-pages", "screen-layout-design", "unravel-design", "unravel-window-design"],
  "dev/messages": ["dev-pages", "notifications", "smoke"],
};
// Every production journey can rely on these screens for entry, setup, or navigation.
const commonRoutes = new Set(["home", "start", "sign-in", "face-id", "key", "welcome"]);
const knownSpecs = new Set([...Object.values(specsByRoute).flat(), "pin-policy", "start-fit", "start-retry"]);
const specPattern = /^tests\/e2e\/(.+)\.(?:spec|test)\.[cm]?[jt]sx?$/;
const appEntryPattern = /^src\/app\/(?:.*\/)?(?:page|route|layout|default|template|error|loading|not-found)\.[cm]?[jt]sx?$/;
const sharedLayoutPattern = /^src\/app\/(?:(?:\[locale\]|dev)\/)?layout\./;
const noBrowserImpact = /^(?:README\.md$|LICENSE$|docs\/|tests\/(?:unit|integration)\/)/;

function git(args: string[]) {
  return execFileSync("git", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
}

function routeFor(file: string) {
  const parts = file.slice("src/app/".length).split("/");
  if (parts[0] === "[locale]") return parts.length === 2 ? "home" : parts[1];
  if (parts.slice(0, 3).join("/") === "api/cron/notifications") return "notifications";
  return parts.slice(0, 2).join("/");
}

function changedImports(files: string[], changed: Set<string>) {
  const config = ts.getParsedCommandLineOfConfigFile("tsconfig.json", {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: ({messageText}) => {
      throw new Error(ts.flattenDiagnosticMessageText(messageText, "\n"));
    },
  });
  const compilerOptions = config?.options ?? {};
  const resolutions = ts.createModuleResolutionCache(process.cwd(), ts.sys.useCaseSensitiveFileNames
    ? (name) => name
    : (name) => name.toLowerCase(), compilerOptions);
  const dependencies = new Map<string, string[]>();

  function imports(file: string) {
    const cached = dependencies.get(file);
    if (cached) return cached;
    const containingFile = resolve(file);
    const result = ts.preProcessFile(readFileSync(containingFile, "utf8"), true, true).importedFiles
      .filter(({fileName}) => fileName.startsWith(".") || fileName.startsWith("@/"))
      .flatMap(({fileName}) => {
        const {resolvedModule} = ts.resolveModuleName(fileName, containingFile, compilerOptions, ts.sys, resolutions);
        if (!resolvedModule || resolvedModule.isExternalLibraryImport) return [];
        return [relative(process.cwd(), resolvedModule.resolvedFileName).replaceAll("\\", "/")];
      });
    dependencies.set(file, result);
    return result;
  }

  const affected = new Map<string, Set<string>>();
  for (const entry of files) {
    const seen = new Set<string>();
    const pending = [entry];
    const matches = new Set<string>();
    for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      if (changed.has(file)) matches.add(file);
      pending.push(...imports(file));
    }
    if (matches.size) affected.set(entry, matches);
  }
  return affected;
}

function selectSpecs(): {reason: string} | string[] {
  let base: string;
  try {
    base = git(["merge-base", "HEAD", "origin/v2"]).trim();
  } catch {
    return {reason: "origin/v2 has no available merge base"};
  }

  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]);
  const diff = git(["diff", "--no-renames", "--name-only", "-z", base, "--"]);
  const changed = new Set((diff + untracked).split("\0").filter(Boolean));
  const changedSource = new Set<string>();
  for (const file of changed) {
    if (specPattern.test(file) || noBrowserImpact.test(file)) continue;
    if (!file.startsWith("src/") || !/\.[cm]?[jt]sx?$/.test(file) ||
        /(?:^src\/(?:i18n|styles|server\/db)\/|^src\/proxy\.|\/layout\.)/.test(file) || !existsSync(file)) {
      return {reason: `shared or unclassified change in ${file}`};
    }
    changedSource.add(file);
  }

  const selected = new Set([...changed].filter((file) => specPattern.test(file) && existsSync(file)));
  if (!changedSource.size) return [...selected];

  const files = [...new Set(git(["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "src", "tests/e2e"])
    .split("\0").filter((file) => file && existsSync(file)))];
  const specs = files.filter((file) => specPattern.test(file));
  const entries = files.filter((file) => appEntryPattern.test(file));
  const affected = changedImports([...specs, ...entries], changedSource);
  const accountedFor = new Set<string>();
  const scopes = new Set<string>();
  let commonRouteChanged = false;
  for (const [entry, matches] of affected) {
    for (const file of matches) accountedFor.add(file);
    if (specPattern.test(entry)) {
      selected.add(entry);
      continue;
    }
    if (sharedLayoutPattern.test(entry)) {
      return {reason: `shared layout depends on changed code via ${entry}`};
    }
    const route = routeFor(entry);
    if (commonRoutes.has(route)) {
      commonRouteChanged = true;
    } else if (Object.hasOwn(specsByRoute, route)) {
      for (const spec of specsByRoute[route]) scopes.add(spec);
    } else {
      return {reason: `no browser spec mapping for ${entry}`};
    }
  }
  const unclassified = [...changedSource].find((file) => !accountedFor.has(file));
  if (unclassified) return {reason: `no app entry point or spec imports ${unclassified}`};

  for (const file of specs) {
    const name = specPattern.exec(file)![1];
    if (scopes.has(name) || !knownSpecs.has(name) || (commonRouteChanged && !/design\.spec\.ts$/.test(file))) {
      selected.add(file);
    }
  }
  return [...selected].sort();
}

const selection = selectSpecs();
if (Array.isArray(selection) && !selection.length) {
  console.log("No browser specs affected by changes against origin/v2.");
} else {
  const filters = Array.isArray(selection)
    ? selection.map((file) => resolve(file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$")
    : [];
  console.log(Array.isArray(selection)
    ? `Running ${selection.length} affected browser spec(s).`
    : `Running the full browser suite: ${selection.reason}.`);
  const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
  const result = spawnSync(process.execPath, [cli, "test", ...process.argv.slice(2), ...filters], {stdio: "inherit"});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
