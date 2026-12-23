// The native supervisor owns Chromium. Each worker owns one page only.
export async function withWarehousePage(chromium,work,{signal,env=process.env}={}) {
  const endpoint=env.LINGTU_SALES_CDP_ENDPOINT;
  const port=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(endpoint)?.[1];
  if(env.LINGTU_SHARED_BROWSER!=='1'||!port||Number(port)>65535||
      env.LINGTU_OVERVIEW_CDP_ENDPOINT!==endpoint)throw Error('菜鸟共享浏览器未就绪');
  signal?.throwIfAborted();
  const connection=await chromium.connectOverCDP(endpoint,{timeout:15000});
  let page,closing;
  const closePage=()=>closing??=page?.close().catch(()=>{});
  try {
    const [context]=connection.contexts();
    if(!context)throw Error('未找到菜鸟登录窗口');
    signal?.throwIfAborted();
    page=await context.newPage();
    signal?.addEventListener('abort',closePage,{once:true});
    signal?.throwIfAborted();
    return await work(page);
  }finally{
    signal?.removeEventListener('abort',closePage);
    await closePage();
    // For a connected browser Playwright disconnects this client.
    await connection.close();
  }
}
