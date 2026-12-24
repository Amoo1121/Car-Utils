import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function snapshot(source, target) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(target);
    chmodSync(target, 0o600);
  } finally {
    db.close();
  }
}

function inspectLedger(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" || db.prepare("PRAGMA foreign_key_check").get()) {
      throw new Error("SQLite 完整性检查失败。");
    }
    const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
    const accounts = tables.has("auth_users");
    if (accounts !== tables.has("user_stores") || (!accounts && !tables.has("app_store"))) {
      throw new Error("不是完整的 Car Utils 数据库。");
    }
    if (accounts) {
      db.prepare("SELECT id, email, password_hash, password_salt FROM auth_users LIMIT 0");
      db.prepare("SELECT user_id, version FROM user_stores LIMIT 0");
    }
    for (const table of ["app_store", "user_stores"]) {
      if (!tables.has(table)) continue;
      for (const row of db.prepare("SELECT payload FROM " + table).iterate()) {
        const store = JSON.parse(row.payload);
        if (!Array.isArray(store?.users) || (store.schemaVersion ?? 0) > 1) {
          throw new Error("账本结构无效或版本过新。");
        }
      }
    }
    return {
      users: accounts ? db.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n : 0,
      stores: accounts ? db.prepare("SELECT COUNT(*) AS n FROM user_stores").get().n : 0,
      legacy: tables.has("app_store") && Boolean(db.prepare("SELECT 1 FROM app_store WHERE id = 'default'").get()),
    };
  } finally {
    db.close();
  }
}

// Stage on the same filesystem, validate and snapshot the previous DB before a single rename.
export function replaceLedger(path, reason, prepare) {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true });
  const stage = mkdtempSync(join(directory, ".car-utils-"));
  try {
    const candidate = join(stage, "snap.sqlite");
    prepare(candidate);
    const info = inspectLedger(candidate);
    // Restoring an older snapshot must not sign previously logged-out browsers back in.
    if (reason === "restore") {
      const db = new DatabaseSync(candidate);
      try {
        if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'auth_sessions'").get()) {
          db.exec("DELETE FROM auth_sessions");
        }
      } finally {
        db.close();
      }
    }
    chmodSync(candidate, 0o600);
    if (["-wal", "-shm", "-journal"].some(suffix => existsSync(path + suffix))) {
      throw new Error("检测到数据库日志文件，请确认所有写入进程已正常退出。");
    }
    if (existsSync(path)) {
      const backups = join(directory, "backups");
      mkdirSync(backups, { recursive: true });
      const backup = join(backups, `car-utils-before-${reason}-${Date.now()}.sqlite`);
      snapshot(path, backup);
      info.backup = backup;
    }
    renameSync(candidate, path);
    return info;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
