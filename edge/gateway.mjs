// Trusted release bytes only. No user headers, credentials, query strings,
// redirect targets or upstream response headers cross the gateway.
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const live = 'live.ferrix-os.org';
const apex = 'ferrix-os.org';
const github = 'https://ferrix-os.github.io';
const mime = {
  '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
  '.png':'image/png', '.svg':'image/svg+xml', '.txt':'text/plain', '.xml':'application/xml',
  '.webmanifest':'application/manifest+json'
};
const fields = ['uptime','sampled','managedKiB','freeKiB','cpuBp','switches','rx','tx',
                'rxFrames','txFrames','open','refused','replies','quicRx','quicTx','h3Replies'];

export function loadRelease(dir) {
  const files = new Map();
  for (const prefix of ['', 'assets/']) {
    for (const f of readdirSync(join(dir,prefix), {withFileTypes:true})) {
      if (!f.isFile() || !Object.hasOwn(mime,extname(f.name))) continue;
      files.set('/'+prefix+f.name,readFileSync(join(dir,prefix,f.name)));
    }
  }
  for (const p of ['/index.html','/status.html','/404.html','/assets/logo-mark.svg']) {
    if (!files.has(p)) throw Error('Incomplete Pages build');
  }
  return files;
}

async function bounded(url, limit, ms) {
  const res = await fetch(url,{redirect:'error', signal:AbortSignal.timeout(ms),
    headers:{'accept-encoding':'identity','cache-control':'no-cache'}});
  if (res.status!==200 || Number(res.headers.get('content-length'))>limit) {
    await res.body?.cancel();
    throw Error('Unavailable');
  }
  let size=0;
  const parts=[];
  for await (const part of res.body) {
    size+=part.byteLength;
    if (size>limit) throw Error('Oversize');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function verify(bytes,key,nonce) {
  const mac=createHmac('sha256',key).update('ferrix-stats-v2\n'+nonce+'\n')
    .update(createHash('sha256').update(bytes.subarray(65)).digest()).digest('hex');
  if (bytes[64]!==10 || !timingSafeEqual(Buffer.from(mac), bytes.subarray(0,64))) throw Error('Bad MAC');
  const data=JSON.parse(bytes.subarray(65).toString());
  if (!fields.every(k=>Number.isSafeInteger(data[k]) && data[k]>=0) ||
      data.cpuBp>10000 || data.freeKiB>data.managedKiB || !data.managedKiB ||
      Math.abs(data.sampled-data.uptime)>4) throw Error('Invalid counters');
  const counters=(src,keys)=>Object.fromEntries(keys.map(k=>{
    if(!Number.isSafeInteger(src?.[k]) || src[k]<0) throw Error('Invalid counter '+k);
    return [k,src[k]];
  }));
  const result=counters(data,fields);
  if('services' in data){
    Object.assign(result,counters(data,['kernelMs','peakKiB','success','failure','programFrameRefusals']));
    if(result.success+result.failure!==result.replies || result.peakKiB>result.managedKiB)
      throw Error('Inconsistent counters');
    result.quotaRefusals=counters(data.quotaRefusals,['memory','objects','tasks','kernel','tables']);
    result.drops=counters(data.drops,['noSocket','malformed','notOurs','driverQueue','txQueue']);
    if ('httpErrors' in data) {
      const h=counters(data.httpErrors,['client','server','s404','s500','s503']);
      if(h.client+h.server!==result.failure || h.s404>h.client || h.s500+h.s503>h.server)
        throw Error('Inconsistent status counts');
      result.httpErrors=h;
    }
    if ('unmatched' in data) {
      const u=counters(data.unmatched,['tcp','backlog','charge','udp','icmp','protocol']);
      if(Object.values(u).reduce((sum,n)=>sum+n,0)!==result.drops.noSocket)
        throw Error('Inconsistent packet counts');
      result.unmatched=u;
    }
    if('logResets' in data) Object.assign(result,counters(data,['logResets']));
    if('serialDrops' in data) Object.assign(result,counters(data,['serialDrops']));
    if('logDropped' in data) Object.assign(result,counters(data,['logDropped']));
    result.services={};
    for(const name of ['net','web','signer','lode']){
    if(name==='lode' && !data.services?.lode) continue;
      const s=counters(data.services?.[name],['uptimeMs','cpuNs','rssKiB','peakKiB','restarts']);
      if(s.uptimeMs>result.kernelMs || s.rssKiB>s.peakKiB) throw Error('Invalid service counters');
      result.services[name]=s;
    }
  }
  return JSON.stringify(result);
}

export function gateway({files,key,origin='http://142.93.111.12',pages=github,timeout=1400}) {
  if (key.length!==32) throw Error('Expected 32-byte metrics key');
  let retryAt=0, inflight=0;
  const active=new Map();
  function request(url,limit,ms) {
    if (active.has(url)) return active.get(url);
    if (inflight>=16) return Promise.reject(Error('Busy'));
    inflight++;
    const work=bounded(url,limit,ms).finally(()=>{inflight--;active.delete(url);});
    active.set(url,work);
    return work;
  }
  return createServer(async (req,res)=>{
    const send=(code,type,bytes,source)=>{
      res.writeHead(code,{'Content-Type':type, 'Content-Length':Buffer.byteLength(bytes),
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'no-referrer','X-Ferrix-Source':source});
      res.end(req.method==='HEAD'?undefined:bytes);
    };
    const host=req.headers.host?.split(':')[0].toLowerCase();
    if (host!==live && host!==apex) return send(421,'text/plain','Unknown host','gateway');
    if (!['GET','HEAD'].includes(req.method)) return send(405,'text/plain','Read only','gateway');
    let path=req.url.split('?')[0];
    if (path==='/metrics.json') {
      try {
        const nonce=randomBytes(16).toString('hex');
        const reply=await request(origin+'/sample/'+nonce,4096,timeout);
        return send(200,'application/json',verify(reply,key,nonce),'verified');
      } catch {
        return send(503,'application/json','{"error":"telemetry unavailable"}','offline');
      }
    }
    if (path==='/') path=host===live?'/status.html':'/index.html';
    const file=files.get(path);
    if (!file) return send(404,mime['.html'],files.get('/404.html'),'snapshot');
    const type=mime[extname(path)];
    if (file.length<=65536 && Date.now()>=retryAt) {
      try {
        const remote=await request(origin+(path==='/index.html'?'/project.html':path),file.length,timeout);
        if (!remote.equals(file)) throw Error('Different release');
        return send(200,type,remote,'ferrix');
      } catch { retryAt=Date.now()+10000; }
    }
    try {
      const copy=await request(pages+path,file.length,1800);
      if (copy.equals(file)) return send(200,type,copy,'github-pages');
    } catch { /* Custom-domain redirects, timeouts and outages use the release copy. */ }
    return send(200,type,file,'snapshot');
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const files=loadRelease(process.env.PAGES_DIR);
  const key=readFileSync(process.env.METRICS_KEY);
  gateway({files,key}).listen(19881,'127.0.0.1');
}
