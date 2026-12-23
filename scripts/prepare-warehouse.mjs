import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

// Build only alongside a staged, pinned MIT release. Never patch a live app.
const repository=path.resolve(import.meta.dirname,'..');
const local=path.join(repository,'.local');
const checkout=path.join(local,'LTTLT-cainiao-inventory-0.10.17');
const [outputName='unified-warehouse']=process.argv.slice(2).filter(value=>value!=='--fetch');
if(process.argv.includes('--fetch')){
  fs.mkdirSync(local,{recursive:true});
  if(!fs.existsSync(checkout)){
    execFileSync('git',['clone','--depth','1','--branch','v0.10.17',
      'https://github.com/wucheng520/LTTLT-cainiao-inventory.git',checkout],{stdio:'inherit'});
  }
  const git=(...args)=>execFileSync('git',['-C',checkout,...args],{encoding:'utf8'}).trim();
  if(git('rev-parse','HEAD')!=='c9b55c615cddca4bc03e05370f30bd2397af401b'||git('status','--porcelain')){
    throw Error('云仓源码须为指定官方版本的干净检出');
  }
}
const root=path.join(checkout,'windows/workbench');
function verified(file,hash){
  const source=fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
  if(createHash('sha256').update(source).digest('hex')!==hash)throw Error('云仓源文件校验失败 '+file);
  return source;
}
const inventory=verified('core/sync-cainiao-inventory.js','e546f5edb4f34dc01d21d55c1f50264ef01f252b6eefcd5d8b25886bdfc81cb6');
const runtime=verified('nas/runtime.mjs','b4bf42d74c95ff9d4219ae22e00aa01363ad657e90abc5a2ba3dccd99ef6464e');
const output=path.resolve(local,outputName);
if(path.dirname(output)!==local)throw Error('仅允许写入新构建目录');
fs.mkdirSync(output,{recursive:false});
for(const file of ['core','desktop','nas','scripts','config.json']){
  fs.cpSync(path.join(root,file),path.join(output,file),{recursive:true});
}
for(const [name,digest] of [
  ['package.json','3f3f2171a3906e5ca689e080eeb612dcb59a4acaff4af341b7fae3df3d09a9d7'],
  ['package-lock.json','c6629c911fa188c235a3dd0e84c45e199b8ada9248ed13277f5a42b16817e426'],
]){
  fs.writeFileSync(path.join(output,name),verified(name,digest));
}
const dependencyPatch=fs.readFileSync(path.join(import.meta.dirname,'warehouse-runtime-deps.patch'),'utf8').replaceAll('\r\n','\n');
execFileSync('git',['-c','core.autocrlf=false','apply','--unidiff-zero',
  '--directory='+path.relative(repository,output).split(path.sep).join('/'),'-'],
  {cwd:repository,input:dependencyPatch,stdio:['pipe','inherit','inherit']});
fs.copyFileSync(path.resolve(root,'../../LICENSE'),path.join(output,'LICENSE'));
fs.copyFileSync(path.resolve(import.meta.dirname,'../server/warehouse-browser.mjs'),path.join(output,'core/warehouse-browser.mjs'));
const before=inventory.indexOf('  if (!fs.existsSync(authFile))');
const start=inventory.indexOf('  await page.goto(targetUrl',before);
const end=inventory.indexOf('  } catch(error){if(signal?.aborted)',start);
const after=inventory.indexOf('function refreshCainiaoLogin',end);
const next=inventory.indexOf('async function synchronizeInventory',after);
if(!(before>0&&start>before&&end>start&&after>end&&next>after))throw Error('云仓采集入口不匹配');
let source=inventory.slice(0,before).replace(/^const authFile = .*$/m,'')+
  `  fs.mkdirSync(downloadDir, {recursive:true});
  return withWarehousePage(chromium,async page=>{
`+inventory.slice(start,end)+`
  },{signal});
}
export const exportWithSingleAuthRecovery=exportFromCainiao;
`+inventory.slice(next);
const validation=verified('core/erp/inventory-validation.js','24b5e8d29f63329d9a50b99168da514e67eb246b36abd25ca36eee70111fdf61').replace(
  'const previousRows = previousFile ? readSheetRows(previousFile) : [];',
  `const previousRows = getDb().prepare("SELECT snapshot_date AS 日期,sku AS 货品条码,quantity AS 期末库存 FROM inventory_snapshots WHERE warehouse_id='cainiao' AND snapshot_date=(SELECT MAX(snapshot_date) FROM inventory_snapshots WHERE warehouse_id='cainiao' AND snapshot_date<?) ORDER BY sku").all(uniqueSourceDate(rows)||expectedSourceDate);`);
if(!validation.includes('quantity AS 期末库存'))throw Error('云仓校验入口不匹配');
fs.writeFileSync(path.join(output,'core/erp/inventory-validation.js'),validation);
source=source.slice(0,source.indexOf('  const preliminary ='))+
  "  const validation = validateCainiaoInventoryFile({ file, expectedSourceDate: strictSourceDate, minRows: 10 });\n"+
  source.slice(source.indexOf('  validation.fileHash=')).replace(/^  validation.previousFileHash=.*$/m,"  validation.previousFileHash='';");
fs.writeFileSync(path.join(output,'core/sync-cainiao-inventory.js'),"import {withWarehousePage} from './warehouse-browser.mjs';\n"+source);
const adapted=runtime.replace('spawnProcess=spawn,','sharedQueue,spawnProcess=spawn,')
 .replace('async function run(kind,options={},context={}){',`async function run(kind,options={},context={}){
   if(kind==='login')throw Error('请从工作台打开菜鸟登录');
   if(!sharedQueue||closing)throw Error('共享采集尚未启动');
   return sharedQueue(()=>{if(closing||closed)throw Error('云仓正在停止');return collect(kind,options,context);});
 }
 async function collect(kind,options,context){`)
 .replace("CAINIAO_AUTO_LOGIN_RECOVERY:'1'","CAINIAO_AUTO_LOGIN_RECOVERY:'0'");
if(!adapted.includes('return sharedQueue('))throw Error('云仓队列入口不匹配');
fs.writeFileSync(path.join(output,'nas/runtime.mjs'),adapted);

const settingsFile=path.join(output,'desktop/shared/settings.mjs');
const settings=fs.readFileSync(settingsFile,'utf8');
const shared=settings.replace(/^  if \(!value.cainiaoUsername\) errors.push.*$/m,'')
 .replace(/^  if \(!secretFlags.cainiaoPassword\) errors.push.*$/m,'');
if(shared===settings||shared.includes('请填写菜鸟密码'))throw Error('共享登录设置不匹配');
fs.writeFileSync(settingsFile,shared);
const adapter=path.join(output,'nas/ui-adapter.js');
fs.writeFileSync(adapter,fs.readFileSync(adapter,'utf8').replace(/^ +if\(!state.running\)void api.refreshLogin.*$/m,''));
const html=path.join(output,'desktop/renderer/index.html');
fs.writeFileSync(html,fs.readFileSync(html,'utf8').replace('<form id="accountSettingsForm"', '<p>菜鸟账号使用工作台的登录状态。</p><form hidden id="accountSettingsForm"'));
const css=path.join(output,'desktop/renderer/styles.css');
fs.appendFileSync(css,'\n#accountSettingsForm{display:none!important}\n');
const renderer=path.join(output,'desktop/renderer/renderer.js');
fs.writeFileSync(renderer,fs.readFileSync(renderer,'utf8').replace('return Boolean(settings.cainiaoUsername && settings.secretFlags.cainiaoPassword);','return true; // Shared session is verified when the collector opens its own tab.'));
fs.writeFileSync(path.join(output,'shared-browser.json'),JSON.stringify({version:1,source:'0.10.17'}));
