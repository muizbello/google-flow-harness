import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseMarkdown, projectUrl, validateQueue, nextIndex, reserveSubmission, resolveSubmission } from "../extension/core.js";

const input = "# Film\n\n## First\nA beach at sunrise.\n\n## Second\nA boat on the water.";
const url = "https://flow.google.com/project/abc-123";

test("parses scenes in order and preserves prompt text, including harmless HTML", () => {
  const queue = parseMarkdown("\uFEFF# Film\r\n\r\n## First\r\n<img src=x>\r\nA second line.");
  assert.equal(queue.title, "Film");
  assert.equal(queue.scenes[0].prompt, "<img src=x>\nA second line.");
  assert.equal(queue.scenes[0].status, "pending");
  assert.equal(validateQueue(queue), queue);
});

test("rejects ambiguous, empty and oversized scene files", () => {
  for (const bad of ["", "## First\nText", "# Film\n## First", "# Film\n## Same\nA\n## Same\nB",
    "# Film\nIntroduction\n## First\nA", "# Film\n## First\nA\n# Another\nB",
    "# Film\n## First\n```\ncode\n```", "# Film\n## First\n" + "x".repeat(12001),
    "x".repeat(262145), "# Film\n" + Array.from({ length: 101 }, (_, i) => `## ${i}\nText`).join("\n")]) {
    assert.throws(() => parseMarkdown(bad));
  }
});

test("bounds file size by UTF-8 bytes", () => {
  assert.throws(() => parseMarkdown("# Film\n## First\n" + "🌊".repeat(70000)), /256 KB/);
});

test("project binding rejects other hosts, schemes and routes", () => {
  assert.equal(projectUrl(url + "/?foo=bar#test"), url);
  for (const bad of ["https://flow.google.com/", "https://flow.google.com.evil.test/project/a",
    "http://flow.google.com/project/a", "https://user@flow.google.com/project/a", "https://flow.google.com/project/a/other", "not a url"]) {
    assert.throws(() => projectUrl(bad));
  }
});

test("reserves before submission and refuses duplicate attempts after reopening", () => {
  const original = parseMarkdown(input);
  const reserved = reserveSubmission(original, url);
  assert.equal(original.scenes[0].status, "pending");
  assert.equal(reserved.scenes[0].status, "review");
  const reopened = JSON.parse(JSON.stringify(reserved));
  assert.throws(() => reserveSubmission(reopened, url), /previous submission/);
  assert.equal(reopened.scenes[1].status, "pending");
});

test("only explicit completion advances the queue; retry stays on the same scene", () => {
  const reserved = reserveSubmission(parseMarkdown(input), url);
  const retry = resolveSubmission(reserved, false);
  assert.equal(nextIndex(retry), 0);
  const completed = resolveSubmission(reserveSubmission(retry, url), true);
  assert.equal(nextIndex(completed), 1);
  assert.throws(() => reserveSubmission(completed, url + "-other"), /original Flow project/);
  const finished = resolveSubmission(reserveSubmission(completed, url), true);
  assert.equal(nextIndex(finished), -1);
  assert.throws(() => reserveSubmission(finished, url), /All scenes/);
});

test("rejects corrupt persisted state and impossible scene ordering", () => {
  for (const bad of [null, {}, { version: 1, title: "Film", scenes: [] }]) {
    assert.throws(() => validateQueue(bad));
  }
  const queue = parseMarkdown(input);
  queue.scenes[1].status = "done";
  assert.throws(() => validateQueue(queue), /order/);
  queue.scenes[1].status = "review";
  assert.throws(() => validateQueue(queue), /submission state/);
  assert.throws(() => resolveSubmission(parseMarkdown(input), true), /no submission/);
});

test("sample file is accepted and manifest permissions are restricted to Flow", async () => {
  const sample = await readFile(new URL("../examples/scenes.md", import.meta.url), "utf8");
  assert.equal(parseMarkdown(sample).scenes.length, 2);
  const manifest = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.host_permissions, ["https://flow.google.com/*"]);
  assert.deepEqual(manifest.permissions, ["sidePanel", "storage"]);
  for (const file of [manifest.background.service_worker, manifest.side_panel.default_path, ...manifest.content_scripts[0].js]) {
    await readFile(new URL(`../extension/${file}`, import.meta.url));
  }
});
