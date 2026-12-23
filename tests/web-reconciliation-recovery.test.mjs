import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {retireVersionTriggers} from '../shared/retire-version-triggers.mjs';

test('移除旧版本触发器后仍保留月锁、历史和业务审计',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec(`CREATE TABLE reconciliation_locks(id INTEGER PRIMARY KEY);
   CREATE TABLE reconciliation_history(id INTEGER);
   CREATE TABLE data_version_events(id INTEGER);
   INSERT INTO data_version_events VALUES(1);
   CREATE TRIGGER data_version_reconciliation_locks_insert AFTER INSERT ON reconciliation_locks
     BEGIN SELECT data_version_write_allowed(); END;
   CREATE TRIGGER audit_lock AFTER INSERT ON reconciliation_locks
     BEGIN INSERT INTO reconciliation_history VALUES(new.id); END;
   CREATE TRIGGER month_lock BEFORE DELETE ON reconciliation_locks
     BEGIN SELECT RAISE(ABORT,'MONTH_LOCKED'); END;`);
  assert.throws(()=>db.exec('INSERT INTO reconciliation_locks VALUES(1)'),/data_version_write_allowed/);
  retireVersionTriggers(db);
  retireVersionTriggers(db);
  db.exec('INSERT INTO reconciliation_locks VALUES(1)');
  assert.throws(()=>db.exec('DELETE FROM reconciliation_locks'),/MONTH_LOCKED/);
  assert.equal(db.prepare('SELECT id FROM reconciliation_history').get().id,1);
  assert.equal(db.prepare('SELECT id FROM data_version_events').get().id,1);
 } finally { db.close(); }
});
