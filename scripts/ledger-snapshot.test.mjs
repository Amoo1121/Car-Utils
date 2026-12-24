import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { replaceLedger, snapshot } from "./ledger-snapshot.mjs";

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "ledger-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const live = join(directory, "live.sqlite");
  const source = join(directory, "source.sqlite");
  withDb(live, db => db.exec(`
    CREATE TABLE app_store (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    INSERT INTO app_store VALUES ('default', '{"users":[{"id":"original"}]}');
  `));
  return { directory, live, source };
}

function withDb(path, fn) {
  const db = new DatabaseSync(path);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const owner = path => withDb(path, db => JSON.parse(db.prepare("SELECT payload FROM app_store").get().payload).users[0].id);

test("pre-auth snapshot import and rollback preserve the old data", t => {
  const { live, source } = fixture(t);
  snapshot(live, source);
  withDb(source, db => db.exec("UPDATE app_store SET payload = replace(payload, 'original', 'old-docker')"));
  const result = replaceLedger(live, "migrate", target => snapshot(source, target));
  assert.equal(result.legacy, true);
  assert.equal(owner(live), "old-docker");
  assert.equal(owner(result.backup), "original");
  replaceLedger(live, "restore", target => snapshot(result.backup, target));
  assert.equal(owner(live), "original");
});

test("unrelated or unreadable data does not replace the current file", t => {
  const { directory, live, source } = fixture(t);
  withDb(source, db => db.exec("CREATE TABLE unrelated (id TEXT)"));
  assert.throws(() => replaceLedger(live, "restore", target => snapshot(source, target)), /Car Utils/);
  withDb(source, db => db.exec("CREATE TABLE app_store (id TEXT, payload TEXT); INSERT INTO app_store VALUES ('default', 'bad')"));
  assert.throws(() => replaceLedger(live, "restore", target => snapshot(source, target)), SyntaxError);
  assert.equal(owner(live), "original");
  assert.deepEqual(readdirSync(directory).sort(), ["live.sqlite", "source.sqlite"]);
});

test("restoring an authenticated snapshot invalidates only the restored sessions", t => {
  const { live, source } = fixture(t);
  withDb(source, db => db.exec(`
    CREATE TABLE auth_users (id TEXT, email TEXT, password_hash TEXT, password_salt TEXT);
    CREATE TABLE user_stores (user_id TEXT, version INTEGER, payload TEXT);
    CREATE TABLE auth_sessions (token_hash TEXT);
    INSERT INTO auth_sessions VALUES ('old-session');
    INSERT INTO user_stores VALUES ('a', 5, '{"users":[{"id":"a"}]}');
  `));
  const result = replaceLedger(live, "restore", target => snapshot(source, target));
  assert.equal(result.stores, 1);
  const sessions = path => withDb(path, db => db.prepare("SELECT * FROM auth_sessions").all().length);
  assert.equal(sessions(live), 0);
  assert.equal(sessions(source), 1);
});
