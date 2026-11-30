import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

const files = {
  "/": ["web/index.html", "text/html; charset=utf-8"],
  "/app.css": ["web/app.css", "text/css; charset=utf-8"],
  "/app.js": ["web/app.js", "text/javascript; charset=utf-8"],
  "/conversation.js": ["web/conversation.js", "text/javascript; charset=utf-8"],
  "/session.js": ["web/session.js", "text/javascript; charset=utf-8"],
  "/translator.js": ["web/translator.js", "text/javascript; charset=utf-8"],
  "/capture-processor.js": ["web/capture-processor.js", "text/javascript; charset=utf-8"],
  "/icon.svg": ["web/icon.svg", "image/svg+xml"],
  "/apple-touch-icon.png": ["web/apple-touch-icon.png", "image/png", true],
  "/apple-touch-icon-precomposed.png": ["web/apple-touch-icon.png", "image/png", true],
  "/favicon.ico": ["web/favicon.ico", "image/x-icon", true],
};
const assets = {};
for (const [route, [path, type, binary]] of Object.entries(files)) {
  const contents = await readFile(path);
  assets[route] = binary
    ? { type, encoding: "base64", body: contents.toString("base64") }
    : { type, body: contents.toString("utf8") };
}
const worker = await readFile("worker/index.mjs", "utf8");
const configuredManifest = process.env.TRANSLATOR_SITES_MANIFEST;
const candidates = configuredManifest ? [configuredManifest] : [".openai/hosting.json", ".local/sites-source/.openai/hosting.json"];
let manifestPath;
let manifestText;
for (const candidate of candidates) {
  try { manifestText = await readFile(candidate, "utf8"); manifestPath = candidate; break; }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}
if (!manifestPath) throw new Error("A local Sites manifest is required; see README.md");
const manifest = JSON.parse(manifestText);
if (!manifest.project_id || manifest.static) throw new Error("A Worker Site project_id is required");
await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await writeFile("dist/server/index.js", `${worker}\nexport default createWorker(${JSON.stringify(assets)});\n`);
await copyFile(manifestPath, "dist/.openai/hosting.json");
console.log("Built the Translator Worker");
