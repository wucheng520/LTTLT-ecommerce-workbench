import {openBillTables} from '../apps/overview/lib/bill-tables.mjs';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {mapper,scopedDatabase} from '../shared/erp-database.mjs';
import {openItemTables} from '../apps/purchase/lib/item-tables.mjs';
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const files={purchase:'purchases.sqlite',sales:'sales.sqlite',overview:'overview.sqlite'};
const check=db=>{
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw Error('账本完整性异常');
};
export function mergeErp(source,destination){
  const root=fs.realpathSync(source);
  const target=path.join(fs.realpathSync(path.dirname(destination)),path.basename(destination));
  if(target===root||target.startsWith(root+path.sep))throw Error('请将输出放在独立目录');
  fs.mkdirSync(target,{mode:0o700});
  const file=path.join(target,'erp.sqlite');
  const db=new DatabaseSync(file);
  const inputs=[],seen=new Set(),duplicates=new Set();
  try{
    for(const [id,base] of Object.entries(files)){
      const input=path.join(root,id,base);
      if(fs.realpathSync(input)!==input)throw Error('账本路径异常');
      db.prepare('ATTACH DATABASE ? AS '+id).run(pathToFileURL(input).href+'?mode=ro');
      const list=db.prepare('SELECT type,name,tbl_name,sql FROM '+id+'.sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid').all()
        .filter(o=>!o.name.startsWith('sqlite_')&&!o.name.startsWith('data_version_')&&!o.tbl_name.startsWith('data_version_'));
      for(const o of list){
        if(!/^[a-z_][a-z_0-9]*$/.test(o.name))throw Error('需核对账本对象 '+o.name);
        if(seen.has(o.name))duplicates.add(o.name);
        seen.add(o.name);
      }
      inputs.push({id,list});
    }
    db.exec('PRAGMA foreign_keys=OFF; BEGIN; CREATE TABLE erp_catalog(module TEXT NOT NULL,name TEXT NOT NULL,physical TEXT PRIMARY KEY,UNIQUE(module,name)) STRICT;');
    const add=db.prepare('INSERT INTO erp_catalog VALUES(?,?,?)');
    let tables=0;
    for(const type of ['table','index','view','trigger']){
      for(const {id,list} of inputs){
        const {sql,physical}=mapper(id,duplicates);
        for(const o of list.filter(o=>o.type===type)){
          const name=physical(o.name);
          add.run(id,o.name,name);
          db.exec(sql(o.sql));
          if(type!=='table')continue;
          const src=id+'.'+quote(o.name),dst='main.'+quote(name);
          db.exec('INSERT INTO '+dst+' SELECT * FROM '+src);
          const count=q=>db.prepare('SELECT count(*) n FROM '+q).get().n;
          if(count(src)!==count(dst)||db.prepare('SELECT * FROM '+src+' EXCEPT SELECT * FROM '+dst+' LIMIT 1').get())throw Error(name+' 数据核对异常');
          if(/AUTOINCREMENT/i.test(o.sql)){
            const seq=db.prepare('SELECT seq FROM '+id+'.sqlite_sequence WHERE name=?').get(o.name)?.seq;
            if(seq!==undefined){
              db.prepare('DELETE FROM main.sqlite_sequence WHERE name=?').run(name);
              db.prepare('INSERT INTO main.sqlite_sequence(name,seq) VALUES(?,?)').run(name,seq);
            }
          }
          tables++;
        }
      }
    }
    db.exec('PRAGMA main.user_version='+db.prepare('PRAGMA purchase.user_version').get().user_version);
    for(const {id} of inputs)if(db.prepare('PRAGMA '+id+'.foreign_key_check').get())throw Error(id+' 外键异常');
    check(db);
    db.exec('COMMIT; PRAGMA foreign_keys=ON');
    for(const {id} of inputs)db.exec('DETACH DATABASE '+id);
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='sales_import_stage'").get()){
      db.exec("CREATE TABLE sales_import_stage(import_id TEXT PRIMARY KEY REFERENCES sales__imports(id) ON DELETE CASCADE,headers TEXT NOT NULL,rows_json TEXT NOT NULL) STRICT");
      add.run('sales','sales_import_stage','sales_import_stage');
    }
    openItemTables(db);
    openBillTables(db);
    db.exec("INSERT OR IGNORE INTO erp_catalog SELECT 'overview',name,name FROM sqlite_schema WHERE tbl_name IN ('bill_details','payment_details','bill_lines') OR name GLOB 'bill_details_*' OR name GLOB 'payment_details_*'");
    db.exec("INSERT OR IGNORE INTO erp_catalog SELECT 'purchase',name,name FROM sqlite_schema WHERE tbl_name IN ('purchase_items','purchase_shipments') OR name IN ('item_insert','item_update','item_delete')");
    check(db);
    for(const {id} of inputs){
      const scoped=scopedDatabase(file,id,{readOnly:true});
      try{for(const table of ['imports','audit','workbench_identity'])scoped.prepare('SELECT count(*) FROM '+table).get();}
      finally{scoped.close();}
    }
    fs.writeFileSync(path.join(target,'verified.json'),JSON.stringify({tables,duplicates:[...duplicates]}),{flag:'wx',mode:0o600});
    return tables;
  }finally{db.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log('已核对账本表',mergeErp(process.argv[2],process.argv[3]));
