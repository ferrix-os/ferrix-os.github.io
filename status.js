'use strict';
const el = id => document.getElementById(id);
const show = (id, value) => { el(id).textContent = value; };
const mib = kib => (kib / 1024).toFixed(1) + ' MiB';
const num = n => n.toLocaleString('en-US');
const bytes = n => n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : mib(n / 1024);
const samples = [];
let last, timer, pending, paused = false;
function plot(ms) {
  samples.push(ms);
  if (samples.length > 60) samples.shift();
  const max = Math.max(...samples, 1);
  const pts = samples.map((v,i) => [714 - (samples.length - i - 1) * 12, 100 - 90 * v / max]);
  const d = 'M' + pts.join(' L');
  el('area').setAttribute('d', d + ' V110 H' + pts[0][0] + ' Z');
  el('line').setAttribute('d', d);
  for (const [k,v] of Object.entries({cx:714,cy:pts.at(-1)[1],visibility:'visible'})) el('point').setAttribute(k, v);
  show('period', samples.length + ' of 60 samples');
  show('peak', 'Peak ' + Math.round(max) + ' ms');
}
let previous;
function detail(m) {
  const box=el('services');
  box.replaceChildren();
  if (!m.services) return;
  const dt=previous && previous.services.web.restarts===m.services.web.restarts && (m.kernelMs-previous.kernelMs)/1000;
  for(const [id,key] of [['rate','replies'],['okRate','success'],['errorRate','failure']]){
    show(id,dt>0 && m[key]>=previous[key] ? ((m[key]-previous[key])/dt).toFixed(2) : '—');
  }
  previous=m;
  for(const name of ['net','web','signer','lode']){
    if(name==='lode' && !m.services?.lode) continue;
    const s=m.services[name];
    const row=box.insertRow();
    for(const text of [name,(s.uptimeMs/1000).toFixed(1)+' s',(s.cpuNs/1e9).toFixed(3)+' s',num(s.rssKiB)+' KiB',num(s.peakKiB)+' KiB',num(s.restarts)]){
      row.insertCell().textContent=text;
    }
  }
  show('high',mib(m.peakKiB));
  const metric=(id,n)=>{if(el(id)) show(id,Number.isSafeInteger(n)?num(n):'\u2014');};
  if(el('scope')) show('scope',m.unmatched?'Refusals since service launch, excluding boot checks':'Refusals since kernel boot');
  metric('logResets',m.logResets);
  metric('serialDrops',m.serialDrops);
  metric('logDropped',m.logDropped);
  metric('httpErrors-client',m.httpErrors?.client);
  metric('httpErrors-s404',m.httpErrors?.s404);
  metric('httpErrors-server',m.httpErrors?.server);
  metric('httpErrors-s500',m.httpErrors?.s500);
  metric('httpErrors-s503',m.httpErrors?.s503);
  metric('unmatched-tcp',m.unmatched?.tcp);
  metric('unmatched-backlog',m.unmatched?.backlog);
  metric('unmatched-charge',m.unmatched?.charge);
  metric('unmatched-udp',m.unmatched?.udp);
  metric('unmatched-icmp',m.unmatched?.icmp);
  metric('unmatched-protocol',m.unmatched?.protocol);
  metric('drops-malformed',m.drops?.malformed);
  metric('drops-notOurs',m.drops?.notOurs);
  show('framesLost',num(m.programFrameRefusals));
  show('charges',num(Object.values(m.quotaRefusals).reduce((a,b)=>a+b,0)));
  show('stackDrop',num(m.drops.noSocket+m.drops.notOurs+m.drops.malformed));
  show('wireDrop',num(m.drops.driverQueue+m.drops.txQueue));
}
function render(m, ms, verified) {
  if (!['uptime','sampled','managedKiB','freeKiB','cpuBp','switches','rx','tx','rxFrames','txFrames','open','refused','replies','quicRx','quicTx','h3Replies'].every(k => Number.isSafeInteger(m[k]) && m[k]>=0)
    || m.cpuBp>10000 || m.freeKiB>m.managedKiB || Math.abs(m.uptime-m.sampled)>4 || m.uptime===last) throw Error();
  if (m.uptime < last) samples.length=0;
  detail(m);
  last=m.uptime;
  const t = m.uptime;
  show('up', t>=86400 ? Math.floor(t/86400)+'d '+Math.floor(t/3600)%24+'h' :
    [Math.floor(t/3600), Math.floor(t/60)%60, t%60].map(n=>String(n).padStart(2,'0')).join(':'));
  show('lat', Math.round(ms)+' ms');
  show('cpu', (m.cpuBp/100).toFixed(2)+'%');
  show('mem', mib(m.managedKiB-m.freeKiB));
  show('managed', 'of '+mib(m.managedKiB)+' managed');
  show('free',mib(m.freeKiB));
  show('rx',bytes(m.rx));
  show('tx',bytes(m.tx));
  show('quic',num(m.quicRx)+' / '+num(m.quicTx));
  show('h3',num(m.h3Replies));
  show('frames',num(m.rxFrames)+' / '+num(m.txFrames));
  for (const key of ['open','replies','switches','refused']) show(key,num(m[key]));
  plot(ms);
  el('state').className='live';
  show('state','Live');
  const proto = performance.getEntriesByName(new URL('/metrics.json',location.href).href).at(-1)?.nextHopProtocol;
  const wire = proto==='h3' ? 'HTTP/3' : proto==='h2' ? 'HTTP/2' : proto==='http/1.1' ? 'HTTP/1.1' : 'HTTPS';
  show('detail',(verified ? 'Verified by gateway' : (location.protocol==='https:' ? 'Ferrix · '+wire : 'Direct HTTP · unverified'))+' · '+new Date().toLocaleTimeString()+' · 5 s interval');
}
function clear(status,message) {
  for (const node of document.querySelectorAll('strong, dd')) node.textContent='—';
  samples.length=0; last=undefined;previous=undefined;el('services').replaceChildren();
  for (const id of ['line','area']) el(id).removeAttribute('d');
  el('point').setAttribute('visibility','hidden');
  el('state').className='';
  show('managed','Managed memory'); show('peak','—'); show('period','No live samples');
  show('state',status); show('detail',message);
}
async function refresh(){
  clearTimeout(timer);
  if (paused || document.hidden || pending) return;
  const start=performance.now();
  const controller=pending=new AbortController();
  const cancel=setTimeout(()=>controller.abort(),3500);
  try{
    const r=await fetch('/metrics.json',{cache:'no-store',credentials:'omit',signal:controller.signal});
    if(!r.ok) throw Error();
    const m=await r.json();
    if(!paused && !document.hidden) render(m,performance.now()-start,location.protocol==='https:' && r.headers.get('X-Ferrix-Source')==='verified');
  }catch{
    if(!paused && !document.hidden) clear('Unavailable','No fresh Ferrix telemetry. Retrying in five seconds.');
  }finally{
    pending=null; clearTimeout(cancel);
    if(!paused && !document.hidden) timer=setTimeout(refresh,5000);
  }
}
function resume(){
  if(paused || document.hidden){ pending?.abort();clearTimeout(timer);clear('Paused','Sampling paused'); }
  else refresh();
}
el('toggle').onclick=()=>{paused=!paused;show('toggle',paused?'Resume':'Pause');resume();};
document.addEventListener('visibilitychange',resume);
refresh();
