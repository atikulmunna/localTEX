import { readFileSync } from "node:fs";

/** The web pages the app's capabilities let it open; Tauri refuses every other link. */
export function allowedLinks(): string[] {
  const { permissions } = JSON.parse(
    readFileSync("src-tauri/capabilities/default.json", "utf8"),
  ) as { permissions: (string | { identifier: string; allow?: { url: string }[] })[] };
  return permissions.flatMap((permission) =>
    typeof permission === "object" && permission.identifier === "opener:allow-open-url"
      ? (permission.allow ?? []).map((link) => link.url)
      : [],
  );
}
