import {DatabaseSync,backup} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

// Read only a stopped, extracted backup. The output is for reconciliation,
// never a live database: never publish this private copy or use it to serve writes.
const quote = name => '"' + name.replaceAll('"','""') + '"';
const sources = {
  purchase: '@wuchengerp-data/erp/data/purchase/purchases.sqlite',
  sales: '@wuchengerp-data/erp/data/sales/sales.sqlite',
  overview: '@wuchengerp-data/erp/data/overview/overview.sqlite',
  warehouse: '@appdata/cainiao-warehouse/workspace/data/erp.sqlite',
};
const totals = {
  purchase: 'SELECT count(*),sum(amount_cents),sum(refund_cents),sum(shipping_cents) FROM ',
  sales: 'SELECT count(*),sum(amount) FROM ',
  overview: "SELECT count(*),sum(json_extract(payload,'$.amountCents')) FROM ",
};
const primary = {purchase:'orders',sales:'ledger',overview:'bills'};
function check(db) {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('数据库完整性检查失败');
  if (db.prepare('PRAGMA foreign_key_check').get()) throw Error('发现外键异常');
}
function normalize(db) {
  db.exec(`
    CREATE TABLE purchase_items(
      order_id TEXT NOT NULL, line_no INTEGER NOT NULL, title TEXT NOT NULL,
      sku TEXT, spec TEXT, quantity REAL NOT NULL CHECK(quantity>0), unit TEXT,
      unit_price_cents INTEGER, tracking_no TEXT, logistics_company TEXT,
      PRIMARY KEY(order_id,line_no)
    ) STRICT;
    INSERT INTO purchase_items
    SELECT o.id,j.key+1,j.value->>'title',j.value->>'sku',j.value->>'spec',
      j.value->>'qty',j.value->>'unit',j.value->>'unitPriceCents',
      j.value->>'trackingNo',j.value->>'logisticsCompany'
    FROM purchase_orders o,json_each(o.items) j;
    CREATE INDEX purchase_item_sku ON purchase_items(sku);
    CREATE TABLE purchase_shipments AS
      SELECT o.id AS order_id,j.key+1 AS line_no,s.key+1 AS shipment_no,
        s.value->>'trackingNo' AS tracking_no,s.value->>'logisticsCompany' AS logistics_company
      FROM purchase_orders o,json_each(o.items) j,json_each(j.value,'$.shipments') s;
    CREATE TABLE overview_bill_details AS
      SELECT id, payload->>'kind' AS kind,payload->>'billNo' AS bill_no,
        payload->>'party' AS party,payload->>'period' AS period,payload->>'billDate' AS bill_date,
        payload->>'category' AS category,payload->>'owner' AS owner,payload->>'title' AS title,
        payload->>'linkedSource' AS linked_source,payload->>'amountCents' AS amount_cents,
        payload->>'note' AS note,voided FROM overview_bills;
    CREATE UNIQUE INDEX bill_detail_id ON overview_bill_details(id);
    CREATE TABLE overview_bill_lines AS
      SELECT b.id AS bill_id,j.value->>'lineNo' AS line_no,j.value->>'label' AS label,
        j.value->>'amountCents' AS amount_cents,j.value->>'grossCents' AS gross_cents,
        j.value->>'withheldCents' AS withheld_cents,j.value->>'netCents' AS net_cents,
        j.value->>'employerCents' AS employer_cents
      FROM overview_bills b,json_each(b.payload,'$.lines') j;
    CREATE TABLE overview_payment_details AS
      SELECT id,bill_id,reference,voided,payload->>'date' AS payment_date,
        payload->>'direction' AS direction,payload->>'amountCents' AS amount_cents,
        payload->>'component' AS component,payload->>'note' AS note FROM overview_payments;
  `);
}
export async function rehearse(root,destination) {
  if(!root || !destination) throw Error('请提供已解包副本及新输出目录');
  const source=fs.realpathSync(root);
  const target=path.resolve(fs.realpathSync(path.dirname(destination)),path.basename(destination));
  if (target===source || target.startsWith(source+path.sep)) throw Error('输出目录必须独立于恢复副本');
  const files={};
  for (const [id,rel] of Object.entries(sources)) {
    const file=path.join(source,rel);
    if (fs.realpathSync(file)!==file || !fs.statSync(file).isFile()) throw Error('源文件路径异常');
    files[id]=file;
  }
  fs.mkdirSync(target,{mode:0o700});
  const out=new DatabaseSync(path.join(target,'erp.sqlite'));
  const report={tables:{},totals:{}};
  try {
    for (const [id,file] of Object.entries(files)) {
      const db=new DatabaseSync(file,{readOnly:true});
      try {
        check(db);
        if (id==='warehouse') {
          await backup(db,path.join(target,'warehouse.sqlite'));
          const copy=new DatabaseSync(path.join(target,'warehouse.sqlite'),{readOnly:true});
          try {
            check(copy);
            for (const name of ['warehouses','skus','inventory_snapshots','inventory_movements']) {
              const q='SELECT count(*) n FROM '+quote(name);
              const n=db.prepare(q).get().n;
              if(copy.prepare(q).get().n!==n) throw Error('云仓数量不一致');
              report.tables['warehouse_'+name]=n;
            }
          } finally { copy.close(); }
          continue;
        }
        out.prepare('ATTACH DATABASE ? AS src').run(pathToFileURL(file).href+'?mode=ro');
        try {
          out.exec('BEGIN');
          for (const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
            if (id==='purchase' && ['purchase_items','purchase_shipments'].includes(name)) continue;
            if (/^(sqlite_|data_version_|workbench_|agent_|mobile_sessions$|integration_edit_drafts$)/.test(name)) continue;
            const table=id+'_'+name;
            out.exec('CREATE TABLE '+quote(table)+' AS SELECT * FROM src.'+quote(name));
            const n=db.prepare('SELECT count(*) n FROM '+quote(name)).get().n;
            if(out.prepare('SELECT count(*) n FROM '+quote(table)).get().n!==n) throw Error(table+' 数量不一致');
            report.tables[table]=n;
          }
          const query=totals[id], table=primary[id];
          const before=db.prepare(query+table).get();
          if(JSON.stringify(before)!==JSON.stringify(out.prepare(query+id+'_'+table).get())) throw Error(id+' 汇总不一致');
          report.totals[id]=before;
          out.exec('COMMIT');
        } finally {
          if(out.isTransaction) out.exec('ROLLBACK');
          out.exec('DETACH DATABASE src');
        }
      } finally { db.close(); }
    }
    normalize(out);
    check(out);
    report.items=out.prepare('SELECT count(*) n FROM purchase_items').get().n;
    fs.writeFileSync(path.join(target,'rehearsal.json'),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
    return report;
  } finally { out.close(); }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const report=await rehearse(process.argv[2],process.argv[3]);
  console.log('核对完成',Object.keys(report.tables).length,'张表',report.items,'条采购明细');
}
