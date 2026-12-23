import path from 'node:path';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

// Use the released warehouse renderer and operation contract. Never start
// its standalone public gateway, scheduler or a second login browser here.
export async function registerWarehouse(app,context,{source,dataDir,sharedQueue}) {
  const load=file=>import(pathToFileURL(path.join(source,file)).href);
  const {version}=JSON.parse(fs.readFileSync(path.join(source,'package.json'),'utf8'));
  if(version!=='0.10.17')throw Error('云仓版本不匹配');
  const {browserAssets,rewriteGatewayHtml}=await load('nas/server/gateway.mjs');
  const {createLocalWebServer}=await load('desktop/local-web/server.mjs');
  const {createNasRuntime}=await load('nas/runtime.mjs');
  const assets=browserAssets(),bridges=new Map();
  assets['/shared/ui/vendor/gridjs.css']=path.resolve(import.meta.dirname,'../UI/vendor/gridjs.css');
  const writable=typeof sharedQueue==='function';
  if(writable&&!fs.existsSync(path.join(source,'shared-browser.json')))throw Error('云仓未适配共享登录');
  const runtime=await createNasRuntime({dataDir,...(writable?{sharedQueue}:{spawnProcess(){throw Error('预览期间采集已暂停');}})});
  let pending=0;
  const internal=createLocalWebServer({
    version,port:0,assets,stateDir:dataDir,
    authenticateRequest:async req=>bridges.get(req.headers.authorization),
    dispatch:async(name,payload,actor)=>{
      if(name==='getLocalAccess')return {origin:actor.origin,credentials:[]};
      pending++;
      try{return await runtime.dispatch(name,payload,actor);}
      finally{pending--;}
    }
  });
  try{await internal.start();}catch(error){await runtime.close();throw error;}
  const unsubscribe=runtime.subscribe((type,data)=>typeof type==='string'?internal.publish(type,data):internal.publish(type.type,type.data));
  app.addHook('onClose',async()=>{unsubscribe();try{await internal.stop();}finally{await runtime.close();}});
  const preHandler=async(req,reply)=>{
    if(req.method==='POST')req.headers['x-workbench-csrf']=req.headers['x-csrf-token'];
    await context.requireSession(req,reply);
  };
  app.route({method:['GET','POST'],url:'/warehouse/*',preHandler,async handler(req,reply){
    const prefix=context.publicPrefix(req)+'/warehouse';
    const route='/'+req.params['*'];
    reply.header('cache-control','no-store').header('x-content-type-options','nosniff');
    if(route==='/gateway-bootstrap.js')return reply.type('application/javascript').send(
      'window.__CAINIAO_GATEWAY_PREFIX__='+JSON.stringify(prefix)+';');
    if(route==='/browser/')return reply.redirect(context.publicPrefix(req)+'/web/native-browser.html');
    const allowed=req.method==='POST'?/^\/api\/v1\/call\/[A-Za-z]+$/.test(route):
      Object.hasOwn(assets,route)||/^\/api\/v1\/tasks\/[a-f0-9]{64}$/.test(route)||['/api/v1/session','/api/v1/events','/api/v1/health'].includes(route);
    if(!allowed)return reply.code(404).send({error:'云仓地址无效'});
    const actor=req.workbenchActor,csrf=context.sessionCsrf(req);
    const authorization='Bearer '+randomUUID();
    bridges.set(authorization,{kind:'browser',id:actor.id,write:writable,csrf,origin:actor.origin+prefix});
    try{
      const query=route==='/api/v1/events'?'?after='+encodeURIComponent(req.query.after||'0'):'';
      const response=await fetch(internal.address+route+query,{
        method:req.method,redirect:'error',signal:AbortSignal.timeout(60000),
        headers:{authorization,...(req.method==='POST'?{'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':req.headers['idempotency-key']||''}:{})},
        body:req.method==='POST'?JSON.stringify(req.body):undefined
      });
      reply.code(response.status).type(response.headers.get('content-type')||'application/octet-stream');
      if(route==='/'&&response.ok)return reply.send(rewriteGatewayHtml(await response.text(),prefix));
      return reply.send(Buffer.from(await response.arrayBuffer()));
    }finally{bridges.delete(authorization);}
  }});
  return {start:async()=>{if(writable)await runtime.start();},busy:()=>pending>0};
}
