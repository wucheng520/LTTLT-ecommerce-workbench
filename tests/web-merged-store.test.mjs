import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createApp as purchase} from '../apps/purchase/server.mjs';
import {createApp as sales} from '../apps/sales/server.mjs';
import {createApp as overview} from '../apps/overview/server.mjs';
import {mergeErp} from '../scripts/merge-erp.mjs';
import {snapshotData,restoreSnapshot} from '../server/backup.mjs';
import {loadSources} from '../apps/overview/lib/sources.mjs';
import {assertModuleBackupAvailable} from '../shared/erp-database.mjs';
import {makeBackup as makeSalesBackup,restoreBackup as restoreSalesBackup} from '../apps/sales/lib/backup.mjs';
import {makeBackup as makeOverviewBackup} from '../apps/overview/lib/files.mjs';

test('merged stores keep separate audit, settings and import schemas across writes, restart and restore',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'erp-merge-'));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const source=path.join(root,'source'),target=path.join(root,'combined');
  const apps={purchase,sales,overview};
  for(const [id,create] of Object.entries(apps)){
    const {store}=create({dataDir:path.join(source,id)});
    store.close();
  }
  mergeErp(source,target);
  assert.throws(()=>mergeErp(source,target),/EEXIST/);
  const modules={};
  for(const [id,create] of Object.entries(apps)){
    const dataDir=path.join(target,id);
    modules[id]={dataDir};
    const {store}=create({dataDir});
    try{
      assert.equal(store.db.location(),path.join(target,'erp.sqlite'));
      assert.equal(store.db.prepare("SELECT 'audit' AS value").get().value,'audit');
      if(id!=='overview')store.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('same',?)").run(id);
      assert.equal(store.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='imports'").get().n,1);
    }finally{store.close();}
  }
  for(const id of Object.keys(apps)){
    assert.doesNotThrow(()=>assertModuleBackupAvailable(path.join(source,id),id));
    assert.throws(()=>assertModuleBackupAvailable(path.join(target,id),id),{code:'MERGED_LEDGER_BACKUP'});
  }
  const salesStore=sales({dataDir:path.join(target,'sales')}).store;
  const overviewStore=overview({dataDir:path.join(target,'overview')}).store;
  try{
    for(const [id,snapshot]of [['sales',await makeSalesBackup(salesStore,'before-test')],['overview',await makeOverviewBackup(overviewStore)]]){
      assert.ok(fs.existsSync(path.join(target,'backups',snapshot.name)));
      assert.ok(!fs.existsSync(path.join(target,id,'backups',snapshot.name)));
    }
    assert.throws(()=>restoreSalesBackup(salesStore,'legacy',path.join(root,'module-restore')),{code:'MERGED_LEDGER_BACKUP'});
  }finally{salesStore.close();overviewStore.close();}
  assert.deepEqual(loadSources({purchase:path.join(target,'purchase/purchases.sqlite'),sales:path.join(target,'sales/sales.sqlite')}).errors,[]);
  const copy=path.join(root,'backup'),restored=path.join(root,'restored');
  await snapshotData({modules},copy);
  restoreSnapshot(copy,restored);
  for(const id of ['purchase','sales']){
    const {store}=apps[id]({dataDir:path.join(restored,id)});
    try{assert.equal(store.db.prepare("SELECT value FROM settings WHERE key='same'").get().value,id);}
    finally{store.close();}
  }
});
