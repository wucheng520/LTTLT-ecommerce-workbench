// Legacy databases contain triggers calling a function no longer registered.
// Only detach those hooks. Keep historical records and business audit intact.
export function retireVersionTriggers(db) {
  const rows = db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger'").all()
    .filter(({name,sql}) => /^data_version_[a-z0-9_]+_(insert|update|delete)$/i.test(name)
      && /\bdata_version_write_allowed\s*\(/i.test(sql));
  if (!rows.length) return;
  db.exec('SAVEPOINT retire_versions');
  try {
    for (const {name} of rows) db.exec('DROP TRIGGER IF EXISTS "' + name + '"');
    db.exec('RELEASE retire_versions');
  } catch (error) {
    db.exec('ROLLBACK TO retire_versions; RELEASE retire_versions');
    throw error;
  }
}
