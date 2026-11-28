import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findPrivateData } from "../scripts/check-private.mjs";

test("privacy check detects representative secrets and a local Sites identifier without returning values", () => {
  const samples = [
    ["OpenAI key", "sk-" + "proj-" + "X".repeat(30)],
    ["OpenAI client secret", "ek_" + "X".repeat(30)],
    ["GitHub token", "ghp_" + "X".repeat(30)],
    ["private key", "-----BEGIN " + "PRIVATE KEY-----"],
    ["deployment domain", "https://personal" + ".chatgpt.site"],
    ["local user path", "/Users/" + "somebody/private"],
    ["email", "somebody@" + "personal.example"],
  ];
  for (const [kind, input] of samples) {
    assert.ok(findPrivateData(input).some(item => item.kind === kind), kind);
    assert.ok(findPrivateData(input).every(item => !Object.values(item).includes(input)));
  }
  const id = "project-" + "X".repeat(20);
  assert.equal(findPrivateData(`prefix ${id} suffix`, id)[0].kind, "local Sites project identifier");
});

test("privacy check allows documented synthetic addresses", () => {
  assert.deepEqual(findPrivateData("https://example.chatgpt.site user@example.com user@users.noreply.github.com git@github.com"), []);
});

test("pre-push check finds a removed secret in pushed history without printing it", () => {
  const project = dirname(dirname(fileURLToPath(import.meta.url)));
  const scratch = join(project, ".local");
  mkdirSync(scratch, { recursive: true });
  const fixture = mkdtempSync(join(scratch, "privacy-fixture-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  function git(args) { return execFileSync("git", args, { cwd: fixture, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
  try {
    git(["init", "--initial-branch=main"]);
    const secret = "sk-" + "proj-" + "X".repeat(30);
    writeFileSync(join(fixture, "example.txt"), secret);
    git(["add", "example.txt"]);
    git(["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-m", "Add sample"]);
    writeFileSync(join(fixture, "example.txt"), "safe");
    git(["add", "example.txt"]);
    git(["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-m", "Remove sample"]);
    const head = git(["rev-parse", "HEAD"]);
    const result = spawnSync(process.execPath, [join(project, "scripts/check-private.mjs"), "--push"], {
      cwd: fixture, env, encoding: "utf8", input: `refs/heads/main ${head} refs/heads/main ${"0".repeat(40)}\n`,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /OpenAI key/);
    assert.doesNotMatch(result.stderr + result.stdout, new RegExp(secret));
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});
