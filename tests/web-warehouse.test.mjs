import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { developmentConfig } from "../server/config.mjs";
import { createWebRuntime } from "../server/runtime.mjs";

async function ports() {
  for (let p = 40500; p < 45000; p += 5) {
    const servers = [];
    try {
      for (let n = 0; n < 5; n++) {
        const s = net.createServer();
        servers.push(s);
        await new Promise((r, j) =>
          s.once("error", j).listen(p + n, "127.0.0.1", r),
        );
      }
      return p;
    } catch {
    } finally {
      await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
    }
  }
  throw Error("ports unavailable");
}
const source=path.resolve(process.env.ERP_WAREHOUSE_STAGE||'.local/unified-warehouse');
test('warehouse uses ERP session and separate read-only preview', {skip:!fs.existsSync(path.join(source,'node_modules'))},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cloud-preview-'));
 const config=developmentConfig({stateDir:dir,port:await ports()});

 const runtime=await createWebRuntime(config,{watch:false,warehouseSource:source});
 t.after(async()=>{await runtime.stop();fs.rmSync(dir,{recursive:true,force:true});});
 await runtime.start();
 const headers={host:new URL(config.publicOrigin).host};
 const call=(url,options={})=>runtime.gateway.app.inject({url,headers,...options});
 assert.equal((await call('/warehouse/')).statusCode,401);
 const session=await call('/api/workbench/v1/session');
 assert.equal(session.json().warehouse,true);
 headers.cookie=session.headers['set-cookie'].split(';')[0];
 const page=await call('/warehouse/');
 assert.equal(page.statusCode,200,page.body.slice(0,100));
 assert.ok(page.body.includes('<base href="/warehouse/">'));
 for(const asset of ['gateway-bootstrap.js','web-adapter.js','renderer.js','nas-ui-adapter.js','styles.css','shared/ui/vendor/gridjs.css']){
   assert.equal((await call('/warehouse/'+asset)).statusCode,200,asset);
 }
 const auth=await call('/warehouse/api/v1/session');
 assert.equal(auth.json().csrf,session.json().csrfToken);
 const post=name=>call('/warehouse/api/v1/call/'+name,{method:'POST',payload:{}});
 assert.equal((await post('getInventory')).statusCode,403);
 headers.origin=config.publicOrigin;
 headers['x-csrf-token']=auth.json().csrf;
 for(const name of ['getState','getInventory','getMonthlySales']){
   const result=await post(name);
   assert.equal(result.statusCode,200,result.body.slice(0,150));
   assert.equal(result.json().ok,true);
 }
 assert.equal((await post('runNow')).statusCode,403);
 assert.ok(fs.existsSync(path.join(dir,'data/warehouse/workspace/data/erp.sqlite')));
});

import {withWarehousePage} from '../server/warehouse-browser.mjs';
import {CollectorQueue} from '../server/collector-queue.mjs';
test('warehouse owns only its page and waits for sales on the shared queue',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cloud-queue-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const queue=new CollectorQueue(path.join(dir,'reservation'));
 const events=[];
 const env={LINGTU_SHARED_BROWSER:'1',LINGTU_SALES_CDP_ENDPOINT:'http://127.0.0.1:19222',LINGTU_OVERVIEW_CDP_ENDPOINT:'http://127.0.0.1:19222'};
 const page={close:async()=>events.push('page closed')};
 const context={newPage:async()=>page,close:()=>assert.fail('shared context closed')};
 const chromium={connectOverCDP:async url=>{
   assert.equal(url,env.LINGTU_SALES_CDP_ENDPOINT);
   events.push('connect');
   return {contexts:()=>[context],close:async()=>events.push('disconnect')};
 }};
 const gate=Promise.withResolvers();
 const sales=queue.enqueue('sales','collect',()=>gate.promise);
 const job=queue.enqueue('warehouse','collect',()=>withWarehousePage(chromium,async p=>{
   assert.equal(p,page);throw Error('download cancelled');
 },{env}));
 assert.equal(queue.state('warehouse').state,'queued');
 assert.deepEqual(events,[]);
 gate.resolve();await sales;
 await assert.rejects(job,/download cancelled/);
 assert.deepEqual(events,['connect','page closed','disconnect']);
 await assert.rejects(withWarehousePage(chromium,()=>{}, {env:{...env,LINGTU_SALES_CDP_ENDPOINT:'http://localhost:1'}}),/未就绪/);
 queue.close();
});
const staged=path.resolve(process.env.ERP_WAREHOUSE_STAGE||'.local/unified-warehouse');
test('shared warehouse routes monthly collection to the supervisor and returns scoped task receipts',
 {skip:!fs.existsSync(path.join(staged,'node_modules'))},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shared-test-'));
 const config=developmentConfig({stateDir:dir,port:await ports()});
 let queued=0;
 const runtime=await createWebRuntime(config,{watch:false,warehouseSource:staged,
   warehouseQueue:async()=>{queued++;throw Error('synthetic offline');}});
 t.after(async()=>{await runtime.stop();fs.rmSync(dir,{recursive:true,force:true});});
 await runtime.start();
 const headers={host:new URL(config.publicOrigin).host};
 const call=(url,options={})=>runtime.gateway.app.inject({url,headers,...options});
 const session=await call('/api/workbench/v1/session');
 assert.equal(session.json().warehouseMode,'shared');
 headers.cookie=session.headers['set-cookie'].split(';')[0];
 headers.origin=config.publicOrigin;
 headers['x-csrf-token']=session.json().csrfToken;
 headers['idempotency-key']='offline-test';
 const invoke=()=>call('/warehouse/api/v1/call/syncMonthlySales',{method:'POST',payload:{month:'2026-08',confirmed:true}});
 const result=await invoke();
 assert.equal(result.statusCode,200,result.body);
 const task=result.json().value.taskId;
 assert.equal((await invoke()).json().value.taskId,task);
 assert.equal(queued,1);
 const receipt=await call('/warehouse/api/v1/tasks/'+task);
 assert.equal(receipt.statusCode,200,receipt.body);
 assert.equal(receipt.json().value.status,'failed');
});
