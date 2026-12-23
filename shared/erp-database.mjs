import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

const names={purchase:'purchases.sqlite',sales:'sales.sqlite',overview:'overview.sqlite'};
export function ledgerFile(dir,id){
  if(!Object.hasOwn(names,id))throw Error('账本模块无效');
  const legacy=path.join(dir,names[id]),merged=path.join(dir,'..','erp.sqlite');
  if(path.basename(path.resolve(dir))!==id||!fs.existsSync(merged))return legacy;
  if(fs.existsSync(legacy))throw Error('发现两份账本，请先核对数据目录');
  return merged;
}
// Only identifiers shared by two modules are renamed. Preserve literals,
// bind parameters, comments and the names exposed by schema inspection.
export function mapper(id,duplicates){
  if(!Object.hasOwn(names,id))throw Error('账本模块无效');
  const physical=name=>duplicates.has(name.toLowerCase())?id+'__'+name:name;
  const token=/'(?:''|[^'])*'|--[^\n]*|\/\*[\s\S]*?\*\/|[:@$][a-z_][a-z0-9_]*|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|[a-z_][a-z0-9_]*/gi;
  const sql=text=>text.replace(token,t=>{
    if(/^["`\[]/.test(t))return t[0]+physical(t.slice(1,-1))+t.at(-1);
    if(/^(sqlite_master|sqlite_schema)$/i.test(t))return 'temp.module_catalog';
    return physical(t);
  });
  return {sql,physical};
}
export function scopedDatabase(file,id,options={}){
  const db=new DatabaseSync(file,{timeout:10000,...options});
  try{
    const unified=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='erp_catalog' AND type='table'").get();
    if(!unified){
      if(path.basename(file)==='erp.sqlite')throw Error('ERP 合并账本未通过校验');
      return db;
    }
    const catalog=db.prepare('SELECT * FROM erp_catalog WHERE module=?').all(id);
    if(!catalog.length)throw Error('缺少模块账本');
    const duplicates=new Set(catalog.filter(o=>o.name!==o.physical).map(o=>o.name));
    const {sql}=mapper(id,duplicates);
    db.exec(`CREATE TEMP VIEW module_catalog AS
      SELECT s.type,c.name,COALESCE(t.name,s.tbl_name) AS tbl_name,s.rootpage,s.sql
      FROM main.sqlite_schema s JOIN main.erp_catalog c ON c.physical=s.name
      LEFT JOIN main.erp_catalog t ON t.physical=s.tbl_name
      WHERE c.module='${id}'`);
    const prepare=db.prepare.bind(db),exec=db.exec.bind(db);
    db.prepare=(text,...args)=>prepare(sql(text),...args);
    db.exec=text=>exec(sql(text));
    return db;
  }catch(e){db.close();throw e;}
}
export function openLedger(dir,id){
  return scopedDatabase(ledgerFile(dir,id),id);
}

export function isMergedLedger(dir,id){
  return path.basename(ledgerFile(dir,id))==='erp.sqlite';
}

export function assertModuleBackupAvailable(dir,id){
  if(isMergedLedger(dir,id)){
    throw Object.assign(Error('合并账本请使用 NAS 完整备份和恢复。'),{status:409,code:'MERGED_LEDGER_BACKUP'});
  }
}

export async function backupMergedLedger(db,dir,id){
  const destination=path.join(path.dirname(dir),'backups');
  fs.mkdirSync(destination,{recursive:true,mode:0o700});
  const name='before-'+id+'-'+randomUUID()+'.sqlite';
  if(!fs.lstatSync(destination).isDirectory())throw Error('备份目录不是普通目录');
  const temporary=fs.mkdtempSync(path.join(destination,'.snapshot-'));
  const file=path.join(temporary,name);
  try{
    await backup(db,file);
    fs.chmodSync(file,0o600);
    fs.renameSync(file,path.join(destination,name));
    return {name,files:1};
  }finally{
    fs.rmSync(file,{force:true});
    fs.rmdirSync(temporary);
  }
}
