import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createApp as purchase} from '../apps/purchase/server.mjs';
import {createApp as sales} from '../apps/sales/server.mjs';
import {createApp as overview} from '../apps/overview/server.mjs';
import {stageUnifiedData} from '../scripts/stage-unified-data.mjs';

test('unified staging verifies both databases and preserves identity and the stopped source', async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'erp-stage-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const restore=path.join(root,'restore');
  const erp=path.join(restore,'@wuchengerp-data','erp');
  const warehouse=path.join(restore,'@appdata','cainiao-warehouse');
  for(const [module,create] of Object.entries({purchase,sales,overview})){
    const {store}=create({dataDir:path.join(erp,'data',module)});
    store.close();
  }
  const originalConfig={native:{dataRoot:erp,uvcsIdentity:'legacy'},dataVersion:{enabled:true},
    fnos:{instanceId:'synthetic-instance',allowedUids:['101']},modules:{}};
  for(const file of ['config/web.json','state/gateway/identity.json','browser-profiles/sales/fixture.txt']){
    const destination=path.join(erp,file);
    fs.mkdirSync(path.dirname(destination),{recursive:true});
    fs.writeFileSync(destination,file==='config/web.json'?JSON.stringify(originalConfig):'fixture');
  }
  const warehouseDb=path.join(warehouse,'workspace/data/erp.sqlite');
  fs.mkdirSync(path.dirname(warehouseDb),{recursive:true});
  for(const file of ['dataset.json','master.key','secrets.bin','settings.json']){
    fs.writeFileSync(path.join(warehouse,file),'synthetic fixture');
  }
  const originalWarehouse=new DatabaseSync(warehouseDb);
  originalWarehouse.exec("CREATE TABLE inventory (sku TEXT PRIMARY KEY, qty INTEGER); INSERT INTO inventory VALUES ('DEMO', 4);");
  originalWarehouse.close();
  const before=fs.readFileSync(warehouseDb);
  const target=path.join(root,'candidate');
  const report=await stageUnifiedData(restore,target);
  assert.ok(report.tables>0);
  assert.ok(fs.existsSync(path.join(target,'migration-check.json')));
  assert.ok(fs.existsSync(path.join(target,'data/erp.sqlite')));
  const config=JSON.parse(fs.readFileSync(path.join(target,'config/web.json'),'utf8'));
  assert.deepEqual(config.fnos,originalConfig.fnos);
  assert.equal(config.dataVersion,undefined);
  assert.equal(config.native.uvcsIdentity,undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(erp,'config/web.json'),'utf8')),originalConfig);
  assert.deepEqual(fs.readFileSync(warehouseDb),before);
  const stagedWarehouse=new DatabaseSync(path.join(target,'data/warehouse/workspace/data/erp.sqlite'),{readOnly:true});
  try{assert.equal(stagedWarehouse.prepare("SELECT qty FROM inventory WHERE sku='DEMO'").get().qty,4);}
  finally{stagedWarehouse.close();}
  await assert.rejects(stageUnifiedData(restore,target),{code:'EEXIST'});
});
