"use strict";

const assert = require("node:assert/strict");
const { assertTagsReachable, bumpFor, nextVersion } = require("../../scripts/ci/next-version.js");

const c = (subject, body = "") => ({ subject, body });

assert.equal(bumpFor([c("chore: tidy"), c("docs: readme"), c("ci: pin")]), null);
assert.equal(bumpFor([c("fix: a bug")]), "patch");
assert.equal(bumpFor([c("refactor(x): move"), c("fix: a")]), "patch");
assert.equal(bumpFor([c("fix: a"), c("feat: b")]), "minor");
assert.equal(bumpFor([c("feat: b"), c("fix: a")]), "minor");
assert.equal(bumpFor([c("feat!: drop it")]), "major");
assert.equal(bumpFor([c("fix: a", "BREAKING CHANGE: gone")]), "major");
assert.equal(bumpFor([c("not conventional")]), null);

assert.equal(nextVersion("v1.2.3", [c("fix: a")]), "1.2.4");
assert.equal(nextVersion("v1.2.3", [c("feat: a")]), "1.3.0");
assert.equal(nextVersion("v1.2.3", [c("feat!: a")]), "2.0.0");
assert.equal(nextVersion("v1.2.3", [c("chore: a")]), null);
assert.equal(nextVersion("", [c("feat: first")]), "1.0.0");
assert.equal(nextVersion("", [c("chore: only")]), null);
process.stdout.write("ok next-version\n");

assert.doesNotThrow(() => assertTagsReachable("v1.2.3", ["v1.2.3"]));
assert.doesNotThrow(() => assertTagsReachable("", []));
assert.throws(() => assertTagsReachable("", ["v1.8.0"]), /none is reachable/);
