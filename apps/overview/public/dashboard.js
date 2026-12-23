import {dashboardVisuals} from './dashboard-model.mjs';
import {dashboardExtraMarkup,renderDashboardExtraCharts} from './dashboard-visuals.js';
import {applyChartDefaults,themeColor,chartPalette} from './ui/chart-theme.mjs';
export function renderDashboard({data,esc,money,labels,badge,domainNames,onMonth,onDetails}){
 const $=s=>document.querySelector(s),charts=[],annual=data.grain==='year',t=data.totals;
 const known=keys=>{const values=keys.map(k=>t[k]).filter(v=>v!=null);return values.length?-values.reduce((a,b)=>a+b,0):null;};
 const card=(title,value,note,bucket,featured=false)=>`<button class="kpi ${featured?'featured':''}" data-action="details" data-bucket="${bucket}"><span class="eyebrow">${title}<span>↗</span></span><strong>${value==null?'—':'¥ '+money(value)}</strong><small>${note}</small></button>`;
 const status=x=>data.unavailable?'读取失败':({full:'已确认',partial:'有记录 · 待核对',future:'未到期',missing:'未提供',unavailable:'读取失败'})[x.status];
 const empty=message=>`<div class="chart-empty">${message}</div>`;
 const visuals=dashboardVisuals(data);
 const incomeShops=data.shopIncome.filter(s=>s.amountCents!=null);
 const periodButton=x=>`<button class="period-link btn" data-action="${annual?'dashboard-month':'dashboard-day'}" data-period="${x.period}">${annual?x.label:x.period.slice(5)} ↗</button>`;
 $('#content').innerHTML=`
 ${data.unavailable?'<div class="notice error" role="alert">源账本读取失败，请刷新重试。</div>':''}
 <div class="wc-dashboard"><div class="kpis">${card('收支参考差额',data.difference,'按已录数据计算，不代表利润','reference',true)}${card('平台业务入账',t.income,'平台业务发生额 · 非银行到账','income')}${card('采购及费用实付',known(['purchase','freight','payroll','other']),'采购 + 运费 + 人力 + 其他，扣退款','payments')}${card('期末待付',data.pendingCents,`所选${annual?'年度':'月份'}账单 · 截至 ${data.balanceMonth} 月末`,'debts')}</div>
 <details class="wc-breakdown"><summary>退款与费用</summary><div class="kpis business-kpis-extra">${card('交易净退款',t.refund==null?null:-t.refund,'仅统计所选期间实际发生额','refund')}${card('平台净费用',t.platformFee==null?null:-t.platformFee,'平台已扣费用，净退款保留负值','platformFee')}${card('人力净实付',t.payroll==null?null:-t.payroll,'按付款日期归期，已扣退款','payroll')}${card('其他费用净实付',t.other==null?null:-t.other,'按付款日期归期，已扣退款','other')}</div>
 </details><section class="card trend-card"><div class="card-head"><div><h2>收支趋势</h2><p class="subtle">${annual?'1—12 月':'每日'}收支变化 · 单位：元 · 点击图例可开关曲线</p></div><span class="pill gray">${annual?'月度趋势':'每日趋势'}</span></div><div class="card-body trend-chart chart-frame"><canvas id="trend-chart" role="img" aria-label="${data.periodLabel}收支趋势折线图，明细见下方期间数据表"></canvas>${data.trend.every(x=>x.difference==null)?empty(data.unavailable?'源账本读取失败':'该期间尚无可统计的收支记录'):''}</div><div class="table-note">支出净额包含交易退款、平台费用、采购及费用实付，扣除已归期的费用退款。资金往来不参与计算。点击${annual?'月份进入月度看板':'日期查看当天明细'}。</div></section>
 ${annual?`<section class="card"><div class="card-head"><h2>全年数据覆盖</h2><small>点击月份核对 · 有记录不代表已录全</small></div><div class="month-strip">${data.trend.map(x=>`<button class="month-tile ${esc(x.status)}" data-action="dashboard-month" data-period="${x.period}"><b>${x.label}</b><i></i><span>${status(x)}</span><small>${x.records} 笔记录</small></button>`).join('')}</div></section>`:''}
 <details class="wc-expand"><summary>分类与店铺分析</summary><div class="grid-two dashboard-charts"><section class="card"><div class="card-head"><h2>支出分类对比</h2><small>已录入部分 · 元</small></div><div class="card-body chart breakdown-chart chart-frame"><canvas id="expense-chart" role="img" aria-label="支出分类横向柱状图"></canvas>${data.expenseBreakdown.every(x=>x.amountCents==null)?empty('支出数据未提供'):''}</div><div class="category-pills">${data.expenseBreakdown.filter(x=>x.amountCents==null).map(x=>`<span class="pill gray">${labels[x.key]}未提供</span>`).join('')}</div><div class="table-note">正值为净支出，负值为净退款；点击分类查看来源。</div></section><section class="card"><div class="card-head"><h2>店铺业务入账</h2><small>按已录入金额排序 · 元</small></div><div class="card-body chart shop-chart chart-frame"><canvas id="shop-chart" role="img" aria-label="店铺业务入账对比柱状图"></canvas>${!incomeShops.length?empty(data.unavailable?'源账本读取失败':'店铺入账数据未提供'):''}</div><div class="table-note">展示各店铺平台业务入账；未扣退款与费用。${data.shopIncome.filter(s=>s.amountCents==null).length} 家店铺该项未提供。</div></section></div>
 ${dashboardExtraMarkup({data,visuals,esc,money,labels,domainNames})}
 </details><div class="business-flow"><section class="card"><div class="card-head"><h2>${annual?'年度':'本月'}收支构成</h2><small>点击金额查看来源</small></div><div class="flow-list">${['income','refund','platformFee','purchase','freight','payroll','other'].map(k=>`<div class="flow-row"><span><i class="dot"></i>${labels[k]}</span><button class="btn" data-action="details" data-bucket="${k}"><strong>${money(t[k])}</strong> ↗</button></div>`).join('')}</div></section></div>
 <section class="card" id="period-table"><div class="card-head"><h2>${annual?'各月':'每日'}数据</h2><small>单位：元</small></div><div class="table-wrap period-scroll"><table class="simple"><thead><tr><th>${annual?'月份':'日期'}</th><th class="number">业务入账</th><th class="number">支出净额</th><th class="number">参考差额</th>${['refund','platformFee','purchase','freight','payroll','other'].map(k=>`<th class="number">${labels[k]}</th>`).join('')}<th>数据状态</th></tr></thead><tbody>${data.trend.map(x=>`<tr><td>${periodButton(x)}</td><td class="number">${money(x.income)}</td><td class="number">${money(x.outflow)}</td><td class="number emph">${money(x.difference)}</td>${['refund','platformFee','purchase','freight','payroll','other'].map(k=>`<td class="number">${money(x.totals[k]==null?null:-x.totals[k])}</td>`).join('')}<td><span class="pill ${x.status==='full'?'good':['missing','future'].includes(x.status)?'gray':''}">${status(x)}</span></td></tr>`).join('')}</tbody></table></div></section>
 <div class="toolbar"><span class="muted">其他流水单独查看</span><div class="actions"><button class="btn" data-action="details" data-bucket="transfer">资金往来 ${money(t.transfer)} ↗</button><button class="btn" data-action="details" data-bucket="unknown">待核对流水 ↗</button><button class="btn" data-action="details" data-bucket="excluded">未计入记录 ↗</button></div></div>
 </div>`;
 if(window.frameElement?.dataset.wired&&!annual){
   const links=document.createElement('div');
   links.className='wc-links';
   for(const [id,label] of [['sales','销售对账'],['purchase','采购订单'],['freight','运费记录'],['reference','收支差额明细']]){
     const button=document.createElement('button');
     button.type='button';button.textContent=label+' ↗';
     button.onclick=()=>id==='reference'?onDetails('reference'):
       window.frameElement.dispatchEvent(new CustomEvent('wc-detail',{detail:{id,month:data.period}}));
     links.append(button);
   }
   $('#content .wc-breakdown').after(links);
 }
 // Keep in-page anchors from changing the application's hash route.
 $('#content a[href="#period-table"]')?.addEventListener('click',e=>{e.preventDefault();$('#period-table').scrollIntoView({behavior:'smooth'});});
 const axis={grid:{color:themeColor('--lt-line')},ticks:{color:themeColor('--lt-muted'),font:{size:11},callback:v=>new Intl.NumberFormat('zh-CN',{notation:Math.abs(v)>=10000?'compact':'standard',maximumFractionDigits:1}).format(v)}};
 const tooltip={backgroundColor:themeColor('--lt-ink'),padding:12,callbacks:{label:ctx=>ctx.dataset.label+'：¥ '+money(Math.round(ctx.parsed.y*100))}};
 const base={responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{display:false},tooltip:{...tooltip,callbacks:{label:ctx=>'¥ '+money(Math.round(ctx.parsed.x*100))}}}};
 charts.push(createThemedChart($('#trend-chart'),{type:'line',data:{labels:data.trend.map(x=>x.label),datasets:[
  ['income','已录业务入账',themeColor('--lt-chart-1')],['outflow','已录支出净额',themeColor('--lt-chart-2')],['difference','已录参考差额',themeColor('--lt-chart-3')]
 ].map(([key,label,color])=>({label,data:data.trend.map(x=>x[key]==null?null:x[key]/100),borderColor:color,backgroundColor:color,borderWidth:2.4,tension:0,spanGaps:false,pointRadius:annual?4:2.5,pointHoverRadius:6}))},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},plugins:{legend:{position:'bottom',labels:{usePointStyle:true,boxWidth:7,boxHeight:7,padding:24,color:themeColor('--lt-ink-2'),font:{size:12}}},tooltip},scales:{x:{grid:{display:false},ticks:{color:themeColor('--lt-muted'),maxTicksLimit:annual?12:16}},y:{...axis,beginAtZero:true}},onClick:(_e,elements)=>{if(elements.length){const p=data.trend[elements[0].index].period;annual?onMonth(p):onDetails('reference',{date:p});}}}}));
 charts.push(createThemedChart($('#expense-chart'),{type:'bar',data:{labels:data.expenseBreakdown.map(x=>labels[x.key]),datasets:[{data:data.expenseBreakdown.map(x=>x.amountCents==null?null:x.amountCents/100),backgroundColor:chartPalette(),borderRadius:4,maxBarThickness:24}]},options:{...base,indexAxis:'y',scales:{x:axis,y:{grid:{display:false},ticks:{color:themeColor('--lt-muted'),font:{size:11}}}},onClick:(_e,elements)=>{if(elements.length)onDetails(data.expenseBreakdown[elements[0].index].key);}}}));
 $('#shop-chart').parentElement.style.height=Math.max(280,incomeShops.length*42+35)+'px';
 charts.push(createThemedChart($('#shop-chart'),{type:'bar',data:{labels:incomeShops.map(s=>s.name),datasets:[{data:incomeShops.map(s=>s.amountCents/100),backgroundColor:themeColor('--lt-muted'),borderRadius:4,maxBarThickness:22}]},options:{...base,indexAxis:'y',scales:{x:axis,y:{grid:{display:false},ticks:{color:themeColor('--lt-muted'),font:{size:11}}}},onClick:(_e,elements)=>{if(elements.length)onDetails('income',{owner:incomeShops[elements[0].index].id});}}}));
 charts.push(...renderDashboardExtraCharts({root:$('#content'),data,visuals,money,labels,onMonth,onDetails}));
 return {destroy(){charts.forEach(c=>c.destroy());}};
}

// Presentation only: keep each chart's data, callbacks and explicit options intact.
function createThemedChart(...args){applyChartDefaults(Chart,Number(getComputedStyle(document.documentElement).getPropertyValue('--font-scale'))||1);return new Chart(...args);}
