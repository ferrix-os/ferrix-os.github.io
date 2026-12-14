import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {gateway,loadRelease} from './gateway.mjs';
import {once} from 'node:events';

const files=loadRelease(process.env.PAGES_DIR);
const servers=[];
const key=randomBytes(32);
async function start(s){
  servers.push(s);
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  return 'http://127.0.0.1:'+s.address().port;
}
let mode='ok',fallback=true,replay,seen=0;
const origin=await start(createServer((req,res)=>{
  seen++;
  assert.equal(req.headers.cookie,undefined);
  assert.equal(req.headers.authorization,undefined);
  assert.ok(!req.url.includes('?'));
  if(mode==='timeout')return;
  if(mode==='redirect'){res.writeHead(301,{Location:'http://127.0.0.1:1/'});return res.end();}
  if(mode==='error'){res.writeHead(503);return res.end();}
  if(mode==='oversize')return res.end(Buffer.alloc(102400));
  if(mode==='wrong')return res.end('altered');
  if(mode==='replay')return res.end(replay);
  if(req.url.startsWith('/sample/')){
    let j='{"uptime":20,"sampled":19,"managedKiB":500000,"freeKiB":480000,"cpuBp":350,"switches":5,"rx":6,"tx":8,"rxFrames":1,"txFrames":2,"open":1,"refused":0,"replies":7,"quicRx":1,"quicTx":1,"h3Replies":1}';
    if(mode==='extended'||mode==='invalid'){
      const service={uptimeMs:19000,cpuNs:10456,rssKiB:30,peakKiB:mode==='invalid'?29:31,restarts:0,private:123};
      j=JSON.stringify({...JSON.parse(j),serialDrops:3,kernelMs:20000,peakKiB:20000,success:6,failure:1,programFrameRefusals:0,
        quotaRefusals:{memory:1,objects:0,tasks:0,kernel:0,tables:0},
        drops:{noSocket:0,malformed:0,notOurs:0,driverQueue:0,txQueue:0},
        services:{net:service,web:service,signer:service}});
    }
    replay=createHmac('sha256',key).update('ferrix-stats-v2\n'+req.url.slice(8)+'\n').update(createHash('sha256').update(j).digest()).digest('hex')+'\n'+j;
    return res.end(replay);
  }
  res.end(files.get(req.url==='/project.html'?'/index.html':req.url));
}));
const pages=await start(createServer((req,res)=>{
  if(!fallback)res.writeHead(301,{Location:'https://ferrix-os.org/'});
  res.end(files.get(req.url));
}));
try {
  for(mode of ['ok','extended','invalid','wrong','replay','error','timeout','redirect','oversize','snapshot']){
    fallback=mode!=='snapshot';
    if(!fallback) mode='error';
    const server=gateway({files,key,origin,pages,timeout:120});
    const url=new URL(await start(server));
    const get=async(path,host='live.ferrix-os.org',method='GET')=>{
      const {request}=await import('node:http');
      const r=request(url+path.slice(1),{method,headers:{host,authorization:'private',cookie:'private'}});
      r.end();
      const [resp]=await once(r,'response');
      const parts=[];
      for await (const chunk of resp) parts.push(chunk);
      return [resp.statusCode,resp.headers['x-ferrix-source'],Buffer.concat(parts)];
    };
    for(const host of ['ferrix-os.org','live.ferrix-os.org']){
      const [code,source,data]=await get('/?private',host);
      assert.equal(code,200);
      assert.equal(source,['extended','invalid','ok'].includes(mode)?'ferrix':fallback?'github-pages':'snapshot');
      assert.deepEqual(data,files.get(host.startsWith('live.')?'/status.html':'/index.html'));
    }
    const [code,source,data]=await get('/metrics.json');
    assert.equal(code,['extended','ok'].includes(mode)?200:503);
    if(mode==='extended'){
      const service=JSON.parse(data).services.web;
      assert.equal(JSON.parse(data).serialDrops,3);
      assert.equal(service.peakKiB,31);
      assert.equal(service.private,undefined);
    }
    if(code===200){assert.equal(source,'verified');assert.equal(JSON.parse(data).replies,7);}
    else assert.equal(JSON.parse(data).uptime,undefined);
    assert.equal((await get('/','bad.invalid'))[0],421);
    assert.equal((await get('/metrics.json',undefined,'POST'))[0],405);
    assert.equal((await get('/../metrics.key'))[0],404);
    assert.equal((await get('/',undefined,'HEAD'))[2].length,0);
    console.log('PASS',fallback?mode:'double outage / redirect loop');
  }
  assert.ok(seen>0);
} finally { for (const server of servers) {server.close();server.closeAllConnections();} }
