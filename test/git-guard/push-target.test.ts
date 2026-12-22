import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addPushableRemote, callTool, head, makeRepo } from "./harness.ts";

const gitOut = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const branches = (bare: string) => gitOut(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort();
const commitStaged = (repo: string) =>
	gitOut(repo, "-c", "user.name=Test User", "-c", "user.email=tester@example.test", "commit", "-q", "-m", "Add a thing");

test("a branch that tracks origin/main and is pushed to a fork goes there under its own name", async () => {
	const repo = makeRepo("pr/x");
	addPushableRemote(repo, "origin");
	gitOut(repo, "branch", "-q", "--set-upstream-to=origin/main", "pr/x");
	const fork = addPushableRemote(repo, "fork");
	commitStaged(repo);
	const r = await callTool({ cwd: repo, tool: "git_push", args: { remote: "fork" } });
	assert.equal(r.isError, false, r.text);
	assert.match(r.dialogs[0].title, /^Push 1 commit\(s\) to fork\/pr\/x \(new upstream\)\?$/);
	assert.deepEqual(branches(fork), ["main", "pr/x"]);
	assert.equal(gitOut(fork, "rev-parse", "pr/x"), head(repo));
	assert.equal(gitOut(repo, "rev-parse", "--abbrev-ref", "pr/x@{upstream}"), "fork/pr/x");
});

test("commits already on the remote are not checked, so merging main by another author still pushes", async () => {
	const repo = makeRepo("topic");
	const origin = addPushableRemote(repo, "origin");
	commitStaged(repo);
	gitOut(repo, "push", "-q", origin, "topic");
	gitOut(repo, "fetch", "-q", "origin");
	gitOut(repo, "branch", "-q", "--set-upstream-to=origin/topic", "topic");
	// main gains a commit by someone else, then topic merges main
	gitOut(repo, "checkout", "-q", "main");
	writeFileSync(join(repo, "b.txt"), "b\n");
	gitOut(repo, "add", "b.txt");
	gitOut(repo, "-c", "user.name=Other Person", "-c", "user.email=other@example.test", "commit", "-q", "-m", "Other work");
	gitOut(repo, "push", "-q", origin, "main");
	gitOut(repo, "fetch", "-q", "origin");
	gitOut(repo, "checkout", "-q", "topic");
	gitOut(repo, "-c", "user.name=Test User", "-c", "user.email=tester@example.test", "merge", "-q", "--no-ff", "-m", "Merge main", "origin/main");
	const r = await callTool({ cwd: repo, tool: "git_push", args: {} });
	assert.equal(r.isError, false, r.text);
	assert.match(r.dialogs[0].title, /^Push 1 commit\(s\) to origin\/topic\?$/);
	assert.equal(gitOut(origin, "rev-parse", "topic"), head(repo));
});

test("commits already on another remote are not checked when pushing to a fork", async () => {
	const repo = makeRepo("topic");
	const origin = addPushableRemote(repo, "origin");
	const fork = addPushableRemote(repo, "fork");
	commitStaged(repo);
	// upstream main gains a commit by someone else that the fork never had, then topic merges it
	gitOut(repo, "checkout", "-q", "main");
	writeFileSync(join(repo, "b.txt"), "b\n");
	gitOut(repo, "add", "b.txt");
	gitOut(repo, "-c", "user.name=Other Person", "-c", "user.email=other@example.test", "commit", "-q", "-m", "Other work");
	gitOut(repo, "push", "-q", origin, "main");
	gitOut(repo, "fetch", "-q", "origin");
	gitOut(repo, "checkout", "-q", "topic");
	gitOut(repo, "-c", "user.name=Test User", "-c", "user.email=tester@example.test", "merge", "-q", "--no-ff", "-m", "Merge main", "origin/main");
	const r = await callTool({ cwd: repo, tool: "git_push", args: { remote: "fork" } });
	assert.equal(r.isError, false, r.text);
	assert.match(r.dialogs[0].title, /^Push 2 commit\(s\) to fork\/topic \(new upstream\)\?$/);
	assert.equal(gitOut(fork, "rev-parse", "topic"), head(repo));
});

test("a commit by another author that is not on the remote is still refused", async () => {
	const repo = makeRepo("topic");
	const origin = addPushableRemote(repo, "origin");
	gitOut(repo, "-c", "user.name=Other Person", "-c", "user.email=other@example.test", "commit", "-q", "-m", "Other work");
	const r = await callTool({ cwd: repo, tool: "git_push", args: {} });
	assert.equal(r.isError, true);
	assert.match(r.text, /Push refused/);
	assert.deepEqual(branches(origin), ["main"]);
});

test("a branch that tracks origin/main and is pushed to origin goes there under its own name", async () => {
	const repo = makeRepo("topic");
	const origin = addPushableRemote(repo, "origin");
	gitOut(repo, "branch", "-q", "--set-upstream-to=origin/main", "topic");
	const mainBefore = gitOut(origin, "rev-parse", "main");
	commitStaged(repo);
	const r = await callTool({ cwd: repo, tool: "git_push", args: {} });
	assert.equal(r.isError, false, r.text);
	assert.match(r.dialogs[0].title, /^Push 1 commit\(s\) to origin\/topic \(new upstream\)\?$/);
	assert.deepEqual(branches(origin), ["main", "topic"]);
	assert.equal(gitOut(origin, "rev-parse", "main"), mainBefore);
	assert.equal(gitOut(origin, "rev-parse", "topic"), head(repo));
	assert.equal(gitOut(repo, "rev-parse", "--abbrev-ref", "topic@{upstream}"), "origin/topic");
});

test("a branch pushed to a same-named upstream on the same remote updates it", async () => {
	const repo = makeRepo("topic");
	const origin = addPushableRemote(repo, "origin");
	gitOut(repo, "push", "-q", "--set-upstream", "origin", "topic");
	commitStaged(repo);
	const r = await callTool({ cwd: repo, tool: "git_push", args: {} });
	assert.equal(r.isError, false, r.text);
	assert.match(r.dialogs[0].title, /^Push 1 commit\(s\) to origin\/topic\?$/);
	assert.deepEqual(branches(origin), ["main", "topic"]);
	assert.equal(gitOut(origin, "rev-parse", "topic"), head(repo));
});
