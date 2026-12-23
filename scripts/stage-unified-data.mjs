import fs from 'node:fs';
import path from 'node:path';
import {backup,DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mergeErp} from './merge-erp.mjs';
import {scopedDatabase} from '../shared/erp-database.mjs';
import {BUSINESS_FILES,quoteIdentifier} from '../shared/business-files.mjs';
import {resolveStoredFile} from '../shared/stored-file.mjs';
import {pathToFileURL} from 'node:url';
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export async function stageUnifiedData(restore,dest){
  const root=fs.realpathSync(restore);
  const erp=path.join(root,'@wuchengerp-data/erp');
  const warehouse=path.join(root,'@appdata/cainiao-warehouse');
  const target=path.join(fs.realpathSync(path.dirname(dest)),path.basename(dest));
  if(target===root||target.startsWith(root+path.sep))throw Error('迁移目录必须独立于备份');
  for(const src of [erp,warehouse])if(fs.realpathSync(src)!==src)throw Error('恢复目录无效');
  fs.mkdirSync(target,{mode:0o700});
  const data=path.join(target,'data'),cloud=path.join(data,'warehouse');
  const report={tables:mergeErp(path.join(erp,'data'),data),files:0,references:0};
  function copy(src,dst,exclude=()=>false){
    if(exclude(src))return;
    const stat=fs.lstatSync(src);
    if(stat.isDirectory()){
      fs.mkdirSync(dst,{recursive:true,mode:0o700});
      for(const name of fs.readdirSync(src))copy(path.join(src,name),path.join(dst,name),exclude);
    }else if(stat.isFile()){
      fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(dst,0o600);
      if(digest(src)!==digest(dst))throw Error('复制校验失败');
      report.files++;
    }else throw Error('迁移目录包含链接或特殊文件');
  }
  for(const id of ['purchase','sales','overview']){
    const src=path.join(erp,'data',id),dst=path.join(data,id);
    copy(src,dst,f=>path.dirname(f)===src&&/^(?:backups|restored|recovered|\.integration-start.lock|\.integration-runtime.json|\.web-collector.json|(?:purchases|sales|overview)\.sqlite(?:-wal|-shm|-journal)?)$/.test(path.basename(f)));
    const db=scopedDatabase(path.join(data,'erp.sqlite'),id,{readOnly:true});
    try{
      for(const [table,columns] of Object.entries(BUSINESS_FILES[id])){
        for(const row of db.prepare('SELECT * FROM '+quoteIdentifier(table)).iterate()){
          for(const name of columns)if(row[name]){
            const {file}=resolveStoredFile(dst,row[name]);
            if(table==='image_assets'&&name==='file_path'&&digest(file)!==row.id)throw Error('商品图片校验失败');
            report.references++;
          }
        }
      }
    }finally{db.close();}
  }
  const {openStore}=await import('../apps/purchase/lib/store.mjs');
  const {openOrderImages}=await import('../apps/purchase/lib/order-images.mjs');
  const purchase=openStore(path.join(data,'purchase'));
  try{
    const images=openOrderImages(purchase,{downloader:async()=>{throw Error('离线迁移禁止联网');}});
    const warnings=new Set();
    for(const {id} of purchase.db.prepare('SELECT id FROM imports').all()){
      for(const warning of await images.ingest(id,{downloadLinks:false}))warnings.add(warning);
    }
    report.imageWarnings=warnings.size;
    report.images=purchase.db.prepare('SELECT kind,status,count(*) AS n FROM order_images GROUP BY kind,status').all();
    if(report.images.some(r=>r.kind==='embedded'&&r.status!=='ready'))throw Error('嵌入图片未完整提取');
  }finally{purchase.close();}
  for(const name of ['state','config','browser-profiles']){
    const src=path.join(erp,name);
    copy(src,path.join(target,name),f=>path.basename(f)==='native-uvcs-registration.json');
  }
  const configPath=path.join(target,'config/web.json');
  const config=JSON.parse(fs.readFileSync(configPath,'utf8'));
  delete config.dataVersion;
  delete config.native.uvcsIdentity;
  delete config.native.uvcsSourceMetadataHash;
  config.native.home=path.join(config.native.dataRoot,'home');
  for(const dir of ['home','socket'])fs.mkdirSync(path.join(target,dir),{mode:0o700});
  fs.writeFileSync(configPath,JSON.stringify(config,null,2));
  fs.mkdirSync(cloud,{mode:0o700});
  const workspace=path.join(warehouse,'workspace');
  for(const name of ['dataset.json','master.key','secrets.bin','settings.json','run-receipts.json','local-web-tasks','workspace']){
    const src=path.join(warehouse,name);
    if(!fs.existsSync(src)&&['run-receipts.json','local-web-tasks'].includes(name))continue;
    copy(src,path.join(cloud,name),f=>f===path.join(workspace,'tests','.auth')||
      (path.dirname(f)===path.join(workspace,'data')&&/^erp\.sqlite(?:-shm|-wal|-journal)?$/.test(path.basename(f))));
  }
  const rel='workspace/data/erp.sqlite';
  const source=new DatabaseSync(path.join(warehouse,rel),{readOnly:true});
  try{
    await backup(source,path.join(cloud,rel));
    const db=new DatabaseSync(path.join(cloud,rel),{readOnly:true});
    try{
      if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw Error('云仓库校验失败');
      for(const {name} of source.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()){
        const sql='SELECT count(*) n FROM '+quoteIdentifier(name);
        if(source.prepare(sql).get().n!==db.prepare(sql).get().n)throw Error('云仓表数据异常');
      }
    }finally{db.close();}
  }finally{source.close();}
  fs.writeFileSync(path.join(target,'migration-check.json'),JSON.stringify(report),{flag:'wx',mode:0o600});
  return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(await stageUnifiedData(process.argv[2],process.argv[3]));
