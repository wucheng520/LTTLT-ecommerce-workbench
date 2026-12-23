import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {rehearse} from '../scripts/rehearse-two-databases.mjs';

test('双库演练保留同名表、金额、明细和库存，拒绝覆盖',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'erp-rehearsal-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,'restore'),dest=path.join(dir,'preview');
  const seed=(rel,sql)=>{
    const file=path.join(root,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const db=new DatabaseSync(file);
    try { db.exec(sql); } finally { db.close(); }
  };
  const erp='@wuchengerp-data/erp/data/';
  seed(erp+'purchase/purchases.sqlite',`
    CREATE TABLE orders(id,amount_cents,refund_cents,shipping_cents,items);
    INSERT INTO orders VALUES('A',123,2,4,'[{"title":"零件","sku":"001","qty":2,"shipments":[{"trackingNo":"008"}]}]');
    CREATE TABLE imports(id);INSERT INTO imports VALUES(1);
    CREATE TABLE data_version_events(id);`);
  seed(erp+'sales/sales.sqlite','CREATE TABLE ledger(amount);INSERT INTO ledger VALUES(-25);CREATE TABLE imports(id);');
  seed(erp+'overview/overview.sqlite',`
    CREATE TABLE bills(id,payload,voided);
    INSERT INTO bills VALUES('B','{"billNo":"0002","amountCents":80,"lines":[{"lineNo":"01","amountCents":80}]}',0);
    CREATE TABLE payments(id,bill_id,reference,voided,payload);`);
  seed('@appdata/cainiao-warehouse/workspace/data/erp.sqlite',
    'CREATE TABLE warehouses(id);CREATE TABLE skus(id);INSERT INTO skus VALUES(1);CREATE TABLE inventory_snapshots(id);CREATE TABLE inventory_movements(id);');
  const r=await rehearse(root,dest);
  assert.equal(r.tables.purchase_imports,1);
  assert.equal(r.tables.sales_imports,0);
  assert.equal(r.tables.warehouse_skus,1);
  assert.equal(r.tables.purchase_data_version_events,undefined);
  const db=new DatabaseSync(path.join(dest,'erp.sqlite'),{readOnly:true});
  try {
    assert.equal(db.prepare('SELECT sku FROM purchase_items').get().sku,'001');
    assert.equal(db.prepare('SELECT tracking_no FROM purchase_shipments').get().tracking_no,'008');
    assert.equal(db.prepare('SELECT amount_cents FROM overview_bill_lines').get().amount_cents,80);
  } finally {db.close();}
  await assert.rejects(rehearse(root,dest),/EEXIST/);
  await assert.rejects(rehearse(root,path.join(root,'new')),/独立/);
});
