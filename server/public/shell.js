const publicPrefix = (document.currentScript?.src || '').match(/^(?:https?:\/\/[^/]+)?(\/app\/wuchengerp(?:trial)?)\/web\//)?.[1] || '';
const ids = ["purchase", "sales", "freight", "overview", "settings"],
  status = document.querySelector("#status"),
  message = document.querySelector("#message"),
  firstFrame = document.querySelector("#workspace"),
  retry = document.querySelector("#retry");
let connected = false;
let nativeBrowserEnabled=false;
let retryPage = false;
const settings = document.querySelector('#settings');
const storagePath = document.querySelector('#storage-path');
const copyPath = document.querySelector('#copy-path');
const copyResult = document.querySelector('#copy-result');
const access=document.querySelector('#admin-access');
const adminForm=document.querySelector('#admin-form');
const adminResult=document.querySelector('#admin-result');
const adminBase=publicPrefix+'/apps/purchase/api/month-admin/';
let checking, saving=false, csrfToken;
function clearAdmin(){
  checking?.abort();
  adminForm.reset();
  adminForm.hidden=true;
  adminResult.textContent='';
}
function showAdminForm(status){
  const previous=document.querySelector('#admin-previous');
  const input=previous.querySelector('input');
  previous.hidden=input.disabled=!(status.configured||status.legacyRequired);
  input.name=status.configured?'currentPassword':'legacyPassword';
  previous.querySelector('span').textContent=status.configured?'当前密码':'原采购管理员密码';
  adminForm.querySelector('button').textContent=status.configured?'修改密码':'设置密码';
  adminForm.hidden=false;
}
access?.addEventListener('toggle',async()=>{
  clearAdmin();
  if(!access.open)return;
  if(saving){adminResult.textContent='正在保存…';return;}
  const controller=checking=new AbortController();
  adminResult.textContent='正在读取…';
  try{
    const response=await fetch(adminBase+'status',{cache:'no-store',signal:controller.signal});
    const data=await response.json();
    if(!response.ok||typeof data.configured!=='boolean')throw Error();
    if(controller.signal.aborted)return;
    showAdminForm(data);
    adminResult.textContent='';
  }catch{
    if(!controller.signal.aborted)adminResult.textContent='无法读取密码状态，请收起后重新打开。';
  }
});
adminForm?.addEventListener('submit',async event=>{
  event.preventDefault();
  if(saving||adminForm.hidden)return;
  const body=Object.fromEntries(new FormData(adminForm));
  if(body.password!==body.confirmation){adminResult.textContent='两次输入的新密码不一致';return;}
  saving=true;
  const button=adminForm.querySelector('button');
  button.disabled=true;
  adminResult.textContent='正在保存…';
  try{
    const response=await fetch(adminBase+'password',{
      method:'POST',headers:{'Content-Type':'application/json','X-Workbench-CSRF':csrfToken,'Idempotency-Key':crypto.randomUUID()},
      body:JSON.stringify(body)
    });
    const data=await response.json();
    if(!response.ok){adminResult.textContent=data.error||'保存失败，请重试。';return;}
    if(data.configured!==true)throw Error();
    adminForm.reset();
    if(access.open)showAdminForm({configured:true});
    adminResult.textContent='管理员密码已保存';
    pages.get('purchase')?.dispatchEvent(new Event('wc-admin-updated'));
  }catch{adminResult.textContent='未能确认保存结果，请重新打开查看密码状态。';}
  finally{saving=false;button.disabled=false;}
});
let load;
async function showStorage() {
  const controller = load = new AbortController();
  copyPath.hidden = true;
  copyResult.textContent = '';
  storagePath.textContent = '正在读取…';
  try {
    const response = await fetch(publicPrefix+'/api/workbench/v1/storage', {cache:'no-store',signal:controller.signal});
    if (!response.ok) throw Error();
    const {paths} = await response.json();
    if (load !== controller) return;
    storagePath.textContent = paths.join('\n');
    copyPath.hidden = false;
  } catch {
    if (load === controller) storagePath.textContent = '无法读取数据目录，请刷新重试。';
  }
}
copyPath?.addEventListener('click',async () => {
  try {
    await navigator.clipboard.writeText(storagePath.textContent);
    copyResult.textContent = '已复制';
  } catch { copyResult.textContent = '请选中路径手动复制。'; }
});
let frame=firstFrame, current='', lastBusiness='overview', lastCloud='warehouse';
const pages=new Map(), applied=new WeakMap();
const $=selector=>document.querySelector(selector);
const toggle=$('#collapse');
const cloudIds=['warehouse','warehouse-inventory','warehouse-sales','warehouse-settings'];
const businessIds=['overview','purchase','sales','freight'];
const titles={overview:'经营总览',purchase:'采购管理',sales:'销售管理',freight:'运费管理',warehouse:'菜鸟云仓','native-browser':'菜鸟登录'};
let month=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(0,7);
let jump='';
try{
  const saved=sessionStorage.getItem('wc-month');
  if(validMonth(saved))month=saved;
  compact(localStorage.getItem('wc-compact')==='1');
}catch{}
function compact(value){
  document.documentElement.classList.toggle('compact',value);
  toggle.setAttribute('aria-expanded',String(!value));
  toggle.title=value?'展开菜单':'收起菜单';
  toggle.setAttribute('aria-label',toggle.title);
}
toggle?.addEventListener('click',()=>{
  const value=!document.documentElement.classList.contains('compact');
  compact(value);
  try{localStorage.setItem('wc-compact',String(Number(value)));}catch{}
});
function validMonth(value){return /^20\d\d-(0[1-9]|1[0-2])$/.test(value);}
function remember(value){
  month=value;
  try{sessionStorage.setItem('wc-month',value);}catch{}
}
function applyMonth(page){
  const child=page.contentWindow;
  if(!businessIds.includes(current)||!child?.workbenchPeriod)return true;
  if(!jump&&applied.get(page)===month)return true;
  const ok=child.workbenchPeriod(month,jump===current);
  if(ok===false){
    jump='';
    return false;
  }
  applied.set(page,month);
  jump='';
  return true;
}
function embed(page){
  const doc=page.contentDocument;
  if(!doc?.head)return;
  doc.documentElement.classList.add('wc-embedded');
  if(['purchase','sales','freight'].some(id=>pages.get(id)===page))doc.documentElement.classList.add('wc-desk');
  if(page===pages.get('warehouse'))doc.documentElement.classList.add('wc-cloud');
  if(!doc.querySelector('link[data-shell]')){
    const css=doc.createElement('link');
    css.rel='stylesheet';css.dataset.shell='1';
    css.href=document.querySelector('link[href*="shell.css"]').href;
    doc.head.append(css);
  }
  if(page===frame&&!page.hidden)activate();
}
function activate(){
  if(cloudIds.includes(current)){
    const tab=['dashboard','inventory','sales','settings'][cloudIds.indexOf(current)];
    const target=frame.contentDocument?.querySelector('.view-tab[data-view="'+tab+'"]');
    if(target&&!target.classList.contains('active'))target.click();
  }else applyMonth(frame);
  frame.contentWindow?.dispatchEvent?.(new Event('resize'));
}
function wire(page){
  page.addEventListener('wc-ready',({detail})=>{
    applied.set(page,detail);embed(page);
  });
  page.addEventListener('wc-month',({detail})=>{
    if(page!==frame||page.hidden||!validMonth(detail))return;
    remember(detail);applied.set(page,detail);
  });
  page.addEventListener('wc-admin',()=>{
    if(current!=='purchase'||page!==frame||page.hidden)return;
    location.hash='settings';
    access.open=true;
  });
  page.addEventListener('wc-detail',({detail})=>{
    if(page!==frame||current!=='overview'||!['purchase','sales','freight'].includes(detail.id)||!validMonth(detail.month))return;
    remember(detail.month);jump=detail.id;location.hash=detail.id;
  });
  observePage(page);
}
function observePage(frame){
frame.addEventListener("load", () => {
  embed(frame);
  if (!connected || frame.hidden) return;
  try {
    const doc = frame.contentDocument;
    if (doc?.documentElement.dataset.businessStarted === "true" ||
        !doc?.querySelector("[data-business-startup]")) return;
    const failed = frame.contentWindow.performance
      .getEntriesByType("resource")
      .some((entry) => /\.m?js(?:\?|$)/.test(entry.name) &&
        typeof entry.responseStatus === "number" &&
        (entry.responseStatus === 0 || entry.responseStatus >= 400));
    if (!failed) return;
    retryPage = true;
    message.textContent = "页面资源加载失败，业务台尚未启动。请检查连接后点击重新连接重试。";
    message.hidden = false;
    frame.hidden = true;
    retry.hidden = false;
  } catch { /* Same-origin pages only; connection errors remain handled by connect. */ }
});
}
function select() {
  if(!connected)return;
  retryPage=false;retry.hidden=true;
  const key=location.hash.slice(1);
  const id=ids.includes(key)||nativeBrowserEnabled&&key==='native-browser'?key:'overview';
  const cloud=cloudIds.includes(id),business=businessIds.includes(id);
  if(id!==jump)jump='';
  current=id;
  if(business)lastBusiness=id;
  if(cloud)lastCloud=id;
  if($('#business-entry'))$('#business-entry').href='#'+lastBusiness;
  if($('#warehouse-entry'))$('#warehouse-entry').href='#'+lastCloud;
  for(const a of document.querySelectorAll('header a,aside a')){
    a.setAttribute('aria-current',a.hash==='#'+id?'page':'false');
  }
  if($('#rail'))$('#rail').hidden=!(cloud||business);
  if($('#business-menu'))$('#business-menu').hidden=!business;
  if($('#cloud-menu'))$('#cloud-menu').hidden=!cloud;
  load?.abort();load=undefined;
  if(settings)settings.hidden=id!=='settings';
  if(id!=='settings'&&access?.open){access.open=false;clearAdmin();}
  message.hidden=true;
  for(const [name,page] of pages){
    page.hidden=true;
    if(name==='native-browser'&&id!==name){page.removeAttribute('src');pages.delete(name);if(page!==firstFrame)page.remove();}
  }
  if(id==='settings'){frame.hidden=true;void showStorage();return;}
  const name=cloud?'warehouse':id;
  frame=pages.get(name);
  if(!frame){
    frame=pages.size?document.createElement('iframe'):firstFrame;
    if(frame!==firstFrame){frame.id='workspace-'+name;firstFrame.parentNode.append(frame);}
    if(!frame.dataset?.wired){wire(frame);if(frame.dataset)frame.dataset.wired='true';}
    pages.set(name,frame);
    frame.title=titles[name];
    if(frame.dataset)frame.dataset.month=month;
    const next=publicPrefix+(cloud?'/warehouse/':id==='freight'?'/apps/sales/?workspace=freight#freight?section=center':id==='native-browser'?'/web/native-browser.html':'/apps/'+id+'/');
    if(frame.getAttribute('src')!==next)frame.src=next;
  }
  frame.hidden=false;
  activate();
}
async function connect() {
  try {
    const r = await fetch(publicPrefix+"/api/workbench/v1/session", { cache: "no-store" }),
      s = await r.json();
    if (!r.ok) throw Error(s.error || "连接失败");
    csrfToken=s.csrfToken;
    connected = true;
    const warehouseEntry=document.querySelector('#warehouse-entry');
    if(warehouseEntry){
      warehouseEntry.hidden=!s.warehouse;
      warehouseEntry.textContent=s.warehouseMode==='shared'?'菜鸟云仓':'菜鸟云仓（只读）';
    }
    if(s.warehouse&&!ids.includes('warehouse'))ids.push(...cloudIds);
    nativeBrowserEnabled=s.nativeBrowser?.enabled===true;
    const browserEntry=document.querySelector('#native-browser-entry');
    if(browserEntry)browserEntry.hidden=!nativeBrowserEnabled;
    status.textContent =
      s.actor.login === "local-development"
        ? "开发模式 · 隔离数据"
        : s.actor.label;
    retry.hidden = true;
    select();
  } catch (e) {
    connected = false;
    load?.abort();
    if (settings) settings.hidden = true;
    status.textContent = "连接不可用";
    message.textContent =
      e.message + "\n请检查主机服务和 Tailscale 连接，然后重试。";
    message.hidden = false;
    frame.hidden = true;
    retry.hidden = false;
  }
}
retry.addEventListener("click", () => {
  if (!retryPage) return void connect();
  retryPage = false;
  message.hidden = true;
  frame.hidden = false;
  retry.hidden = true;
  frame.contentWindow.location.reload();
});
window.addEventListener("hashchange", select);
window.addEventListener("offline", () => {
  status.textContent = "网络已断开，请核对未完成操作";
  retry.hidden = false;
});
window.addEventListener("online", connect);
void connect();
