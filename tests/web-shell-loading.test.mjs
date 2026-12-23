import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function fixture(resources,{started=false,hash='#purchase',extraNodes={},summary={enabled:true,pending:2,failed:1}}={}){
 const frame=new EventTarget(),retry=new EventTarget(),window=new EventTarget(),document=new EventTarget(),status={},message={},classes=new Set(),hosting={hidden:true,classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);},add(name){classes.add(name);}}};let reloads=0,timerId=0;
 const timers=new Map(),requests=[],location={hash};
 const links=['purchase','sales','overview','settings'].map(id=>({hash:'#'+id,attributes:{},setAttribute(name,value){this.attributes[name]=value;}}));
 Object.assign(frame,{hidden:true,src:'/apps/purchase/',getAttribute(){return this.src;},contentDocument:{documentElement:{dataset:{businessStarted:String(started)}},querySelector:()=>({})},contentWindow:{performance:{getEntriesByType:()=>resources},location:{reload(){reloads++;}}}});
 const nodes={'#status':status,'#message':message,'#workspace':frame,'#retry':retry,'#settings':{},'#storage-path':{},'#copy-path':new EventTarget(),'#copy-result':{},...extraNodes};
 Object.assign(document,{hidden:false,querySelector:s=>nodes[s],querySelectorAll:()=>links});
 vm.runInNewContext(fs.readFileSync(new URL('../server/public/shell.js',import.meta.url),'utf8'),{document,window,location,AbortController,crypto,FormData:class{constructor(form){return new Map(form.fields);}},setTimeout(callback,delay){const id=++timerId;timers.set(id,{callback,delay});return id;},clearTimeout(id){timers.delete(id);},fetch:async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>url.endsWith('/session')?{csrfToken:'test-only',actor:{login:'local-development',label:'公司成员'}}:summary};}});
 return {nodes,frame,retry,message,status,hosting,classes,document,window,location,links,timers,requests,reloads:()=>reloads};
}
test('启动脚本失败不能永远停在加载画面，重试只重载当前页面',async()=>{
 const f=fixture([{name:'http://127.0.0.1/apps/purchase/app.js',responseStatus:503}]);await new Promise(r=>setImmediate(r));
 f.frame.dispatchEvent(new Event('load'));
 assert.equal(f.message.hidden,false);assert.match(f.message.textContent,/资源.*加载失败/);assert.equal(f.retry.hidden,false);
 f.retry.dispatchEvent(new Event('click'));assert.equal(f.reloads(),1);
});
test('成功加载资源及业务API失败不触发脚本加载重试',async()=>{
 const f=fixture([{name:'http://127.0.0.1/apps/purchase/app.js',responseStatus:200},{name:'http://127.0.0.1/apps/purchase/api/report',responseStatus:503}]);await new Promise(r=>setImmediate(r));f.frame.dispatchEvent(new Event('load'));assert.equal(f.message.hidden,true);assert.equal(f.reloads(),0);
});
test('业务入口已执行时，辅助脚本失败和bootstrap延迟不能隐藏正在启动的页面',async()=>{
 const f=fixture([{name:'http://127.0.0.1/apps/purchase/loading-screen-auto.mjs',responseStatus:503}],{started:true});await new Promise(r=>setImmediate(r));f.frame.dispatchEvent(new Event('load'));assert.equal(f.message.hidden,true);assert.equal(f.reloads(),0);assert.equal(f.frame.hidden,false);
});

test('设置显示数据路径，不请求旧版本服务',async()=>{
 const f=fixture([],{hash:'#settings',summary:{paths:['/vol4/@wuchengerp-data/erp']}});
 await new Promise(r=>setImmediate(r));
 assert.equal(f.nodes['#storage-path'].textContent,'/vol4/@wuchengerp-data/erp');
 assert.equal(f.frame.hidden,true);
 assert.deepEqual(f.requests.map(r=>r.url),['/api/workbench/v1/session','/api/workbench/v1/storage']);
 f.location.hash='#sales';f.window.dispatchEvent(new Event('hashchange'));
 assert.equal(f.frame.src,'/apps/sales/');
 assert.equal(f.nodes['#settings'].hidden,true);
});

test('默认总览，点击明细传递月份，切回时保留原页面',async()=>{
 const f=fixture([],{hash:''});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.frame.src,'/apps/overview/');
 const calls=[],child=Object.assign(new EventTarget(),{dataset:{},getAttribute(){return this.src;},contentWindow:{workbenchPeriod(...args){calls.push(args);}}});
 f.frame.parentNode={append(page){assert.equal(page,child);}};
 f.document.createElement=()=>child;
 f.frame.dispatchEvent(Object.assign(new Event('wc-detail'),{detail:{month:'2026-03',id:'purchase'}}));
 const go=id=>{f.location.hash='#'+id;f.window.dispatchEvent(new Event('hashchange'));};
 assert.equal(f.location.hash,'purchase');
 go('purchase');
 assert.deepEqual(calls,[['2026-03',true]]);
 go('overview');
 assert.equal(f.frame.hidden,false);
 assert.equal(child.hidden,true);
 go('purchase');
 assert.equal(child.hidden,false);
 assert.equal(calls.length,1);
});

test('统一密码按需加载，提交包含会话验证，离开设置清除输入',async()=>{
 const access=new EventTarget(),form=new EventTarget(),input={},button={},label={},result={};
 const previous={querySelector:name=>name==='input'?input:label};
 form.querySelector=()=>button;
 form.reset=()=>{form.fields=[];};
 const f=fixture([],{hash:'#settings',summary:{configured:true,paths:[]},extraNodes:{
   '#admin-access':access,'#admin-form':form,'#admin-previous':previous,'#admin-result':result
 }});
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 await turn();
 access.open=true;access.dispatchEvent(new Event('toggle'));await turn();
 assert.equal(f.requests.at(-1).url,'/apps/purchase/api/month-admin/status');
 assert.equal(input.name,'currentPassword');
 assert.equal(input.disabled,false);
 form.fields=[['password','test-only'],['confirmation','mismatch']];
 form.dispatchEvent(new Event('submit'));await turn();
 assert.match(result.textContent,/不一致/);
 assert.equal(f.requests.length,3);
 form.fields=[['currentPassword','previous'],['password','test-only'],['confirmation','test-only']];
 form.dispatchEvent(new Event('submit'));await turn();
 const {url,options}=f.requests.at(-1);
 assert.equal(url,'/apps/purchase/api/month-admin/password');
 assert.equal(options.headers['X-Workbench-CSRF'],'test-only');
 assert.equal(options.method,'POST');
 assert.equal(form.fields.length,0);
 form.fields=[['password','unsaved']];
 f.location.hash='#purchase';f.window.dispatchEvent(new Event('hashchange'));
 assert.equal(form.fields.length,0);
 assert.equal(access.open,false);
});
