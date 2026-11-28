import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";

const patterns = [
  ["OpenAI key", /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/g],
  ["OpenAI client secret", /\bek_[A-Za-z0-9_-]{20,}\b/g],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
  ["local user path", /\/Users\/[^/\s]+\//g],
  ["deployment domain", /\b[a-z0-9][a-z0-9-]*\.(?:chatgpt\.site|workers\.dev|pages\.dev)\b/gi],
  ["email", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
];

export function findPrivateData(text, projectId = "") {
  const findings = [];
  for (const [kind, pattern] of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[0].toLowerCase();
      if (kind === "deployment domain" && value.startsWith("example.")) continue;
      if (kind === "email" && (value === "git@github.com" || /@(?:example\.(?:com|net|org)|users\.noreply\.github\.com)$/.test(value))) continue;
      findings.push({ kind, offset: match.index });
    }
  }
  if (projectId.length >= 10) {
    const offset = text.indexOf(projectId);
    if (offset !== -1) findings.push({ kind: "local Sites project identifier", offset });
  }
  return findings;
}

function git(args, options = {}) {
  return execFileSync("git", args, { maxBuffer: 128 * 1024 * 1024, ...options });
}

function localProjectId() {
  try {
    const value = JSON.parse(readFileSync(".local/sites-source/.openai/hosting.json", "utf8")).project_id;
    return typeof value === "string" ? value : "";
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw new Error("Could not inspect the local Sites manifest.");
  }
}

function inspect(contents, label, projectId, findings) {
  if (contents.includes(0)) return;
  const text = contents.toString("utf8");
  for (const item of findPrivateData(text, projectId)) {
    const line = text.slice(0, item.offset).split("\n").length;
    findings.push({ kind: item.kind, label: findPrivateData(label, projectId).length ? "path redacted" : label, line });
  }
}

function checkHistory(refs, projectId, findings) {
  if (!refs.length) return 0;
  const listing = git(["rev-list", "--objects", ...refs], { encoding: "utf8" });
  const entries = listing.split("\n").filter(Boolean).map(line => {
    const [id, ...path] = line.split(" ");
    return { id, label: path.join(" ") || "commit metadata" };
  });
  for (const item of entries) {
    if (findPrivateData(item.label, projectId).length) findings.push({ kind: "private data in path", label: "path redacted", line: 0 });
  }
  const batch = git(["cat-file", "--batch"], { input: entries.map(item => item.id).join("\n") + "\n" });
  let cursor = 0;
  for (const item of entries) {
    const end = batch.indexOf(10, cursor);
    if (end < 0) throw new Error("Git object stream is incomplete.");
    const header = batch.subarray(cursor, end).toString("utf8").split(" ");
    const size = Number(header[2]);
    if (!Number.isSafeInteger(size) || size < 0 || end + 1 + size >= batch.length) throw new Error("Git object stream is invalid.");
    const body = batch.subarray(end + 1, end + 1 + size);
    if (header[1] === "blob" || header[1] === "commit") inspect(body, `${item.id.slice(0, 10)} ${item.label}`, projectId, findings);
    cursor = end + 2 + size;
  }
  return entries.length;
}

function checkWorkingTree(projectId, findings) {
  const paths = git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  for (const path of paths) {
    if (findPrivateData(path, projectId).length) findings.push({ kind: "private data in path", label: "path redacted", line: 0 });
    try {
      const contents = lstatSync(path).isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path);
      inspect(contents, path, projectId, findings);
    }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return paths.length;
}

function main() {
  const push = process.argv[2] === "--push";
  const projectId = localProjectId();
  let refs;
  if (push) {
    refs = readFileSync(0, "utf8").split("\n").filter(Boolean).map(line => line.split(" ")[1])
      .filter(id => /^[0-9a-f]{40,64}$/i.test(id) && !/^0+$/.test(id));
  } else refs = ["--all"];
  const findings = [];
  const objects = checkHistory(refs, projectId, findings);
  const files = push ? 0 : checkWorkingTree(projectId, findings);
  if (findings.length) {
    for (const finding of findings) console.error(`${finding.kind}: ${finding.label}:${finding.line}`);
    console.error("Possible private data detected; values are not printed. Inspect before pushing.");
    process.exitCode = 1;
  } else {
    console.log(`Privacy check passed for ${objects} Git objects${push ? "" : ` and ${files} working files`}.`);
    if (!projectId) console.log("Local Sites identifier was unavailable for an exact match check.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch { console.error("Privacy check could not finish; push was not approved."); process.exitCode = 1; }
}
