'use strict';

function buildAgent(opt) {
  const crypto = require('crypto');
  const site = String(opt.site || '');
  const endpoint = String(opt.endpoint || '/collect');
  const feats = new Set(opt.features || []);
  const enabled = opt.enabled !== 0 && opt.enabled !== false;
  const ver = opt.ver || '1';

  const cfg = JSON.stringify({ s: site, e: endpoint, r: Math.max(0, Math.min(100, opt.recordRate | 0)) });

  if (!enabled || !site) {
    const code = `/* disabled */`;
    return { code, etag: etagOf(code) };
  }

  const needClick = feats.has('heat') || feats.has('ev');
  const needDepth = feats.has('depth');
  const needRec = feats.has('rec');

  const parts = [];
  parts.push(`(function(){try{
var C=${cfg},D=document,W=window,L=location;
var vid='',idm='';
function uuid(){
  try{ if(W.crypto&&W.crypto.randomUUID) return W.crypto.randomUUID(); }catch(e){}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){
    var r=Math.random()*16|0,v=c==='x'?r:(r&0x3|0x8);return v.toString(16);});
}
function fp(){
  try{
    var s=(navigator.userAgent||'')+'|'+(W.screen?W.screen.width+'x'+W.screen.height:'')+'|'
      +(navigator.language||'')+'|'+(Intl.DateTimeFormat().resolvedOptions().timeZone||'')
      +'|'+(navigator.hardwareConcurrency||'')+'|'+(W.devicePixelRatio||1);
    var h=0x811c9dc5;
    for(var i=0;i<s.length;i++){h^=s.charCodeAt(i);h=(h*0x01000193)>>>0}
    return 'fp-'+('0000000'+h.toString(16)).slice(-8);
  }catch(e){ return '' }
}
try{
  var ua0=document.currentScript&&document.currentScript.getAttribute('data-uid');
  var uv=W.__ms&&W.__ms.userId?W.__ms.userId:ua0;
  if(uv){ vid='u-'+String(uv).slice(0,40); idm='uid' }
}catch(e){}
if(!vid){
  try{
    var st=localStorage.getItem('_msid');
    if(st){ vid=st; idm='ls' }
    else{ var nv=uuid(); localStorage.setItem('_msid',nv); vid=nv; idm='ls' }
  }catch(e){
    var f=fp(); vid=f||uuid(); idm=f?'fp':'tmp';
  }
}
var t0=Date.now(),lp=L.pathname,sm=0,busy=0;
function send(t,x){try{
var p={sid:vid,idm:idm,site:C.s,t:t,p:lp,u:(''+L.href).slice(0,500),sr:(W.screen?W.screen.width+'x'+W.screen.height:''),ti:(D.title||'').slice(0,300),r:D.referrer||''};
if(x)for(var k in x)p[k]=x[k];
var b=JSON.stringify(p);
if(navigator.sendBeacon&&navigator.sendBeacon(C.e,b))return;
fetch(C.e,{method:'POST',body:b,keepalive:1,credentials:'omit'}).catch(function(){});
}catch(e){}}
function gone(){try{send('leave',{d:Math.round((Date.now()-t0)/1000),sm:sm|0})}catch(e){}}
send('pv');`);

  if (needDepth) {
    parts.push(`try{if('onscroll' in W){W.addEventListener('scroll',function(){
var h=D.documentElement||{},m=(h.scrollHeight||0)-(h.clientHeight||0);
if(m>0){var v=Math.round((W.pageYOffset||h.scrollTop||0)/m*100);if(v>sm)sm=v>100?100:v}
},{passive:1})}}catch(e){}`);
  }

  parts.push(`try{D.addEventListener('visibilitychange',function(){if(D.visibilityState==='hidden')gone()})}catch(e){}
try{W.addEventListener('pagehide',gone)}catch(e){}`);

  parts.push(`try{var P=history.pushState;if(typeof P==='function'){history.pushState=function(){
var r=P.apply(this,arguments);
try{if(L.pathname!==lp){gone();lp=L.pathname;t0=Date.now();sm=0;send('pv')}}catch(e){}
return r}};W.addEventListener('popstate',function(){
try{if(L.pathname!==lp){gone();lp=L.pathname;t0=Date.now();sm=0;send('pv')}}catch(e){}})}catch(e){}`);

  if (needClick) {
    const pushEv = feats.has('ev');
    parts.push(`try{if(!busy){busy=1;D.addEventListener('click',function(e){
try{
${feats.has('heat') ? `var h=D.documentElement||{},pw=h.scrollWidth||0,ph=h.scrollHeight||0;
send('click',{x:Math.round(e.pageX||0),y:Math.round(e.pageY||0),pw:pw,ph:ph});` : ''}
${pushEv ? `var el=e.target;
if(el&&el.closest){el=el.closest('a,button,[data-ms]')}
var nm=el?(el.getAttribute&&el.getAttribute('data-ms')||el.getAttribute&&el.getAttribute('aria-label')||(el.textContent||'').trim().slice(0,40)||el.tagName):'';
if(nm)send('ev',{ev:String(nm).slice(0,60)});` : ''}
}catch(x){}},{capture:1,passive:1})}}catch(e){}`);
  }

  if (feats.has('ev')) {
    parts.push(`try{W.__ms={stat:function(n){if(n)try{send('ev',{ev:String(n).slice(0,60)})}catch(e){}}};W.msStat=W.__ms.stat}catch(e){}`);
  }

  if (needRec) {
    parts.push(`try{
var rec=C.r>0&&Math.random()*100<C.r;
if(rec){var k='_msrec',c=0;try{c=parseInt(localStorage[k]||'0')||0}catch(e){}
if(c<2){try{localStorage[k]=c+1}catch(e){}
var sc=D.createElement('script');sc.async=1;sc.src=${JSON.stringify(endpoint.replace(/\/collect$/, '/rrweb.min.js'))};
${'' /* nonce 由 currentScript 继承，见下 */}
sc.onload=function(){try{
if(!W.rrweb||!W.rrweb.record)return;
var ev=[],done=0,tm=setTimeout(stop,30000);
W.rrweb.record({emit:function(e){if(!done){ev.push(e);if(ev.length>=2000)stop()}}});
D.addEventListener('visibilitychange',function(){if(D.visibilityState==='hidden')stop()});
function stop(){if(done)return;done=1;clearTimeout(tm);
for(var i=0;i<ev.length;i+=100)send('rec',{ri:i/100,rc:Math.ceil(ev.length/100),ev:ev.slice(i,i+100)});
if(!ev.length)send('rec',{ri:0,rc:1,ev:[]})}
}catch(e){}};
var cs=D.currentScript;if(cs&&cs.nonce)sc.nonce=cs.nonce;
(D.head||D.documentElement).appendChild(sc);}}}catch(e){}`);
  }

  parts.push(`}catch(e){}})();`);

  const code = parts.join('\n');
  return { code, etag: etagOf(code) };
}

function etagOf(code) {
  return '"' + require('crypto').createHash('sha256').update(code).digest('hex').slice(0, 16) + '"';
}

const KNOWN = new Set(['ev', 'heat', 'depth', 'rec']);
function parseFeatures(csv) {
  const out = [];
  for (const s of String(csv || '').split(',')) {
    const t = s.trim();
    if (KNOWN.has(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

module.exports = { buildAgent, etagOf, parseFeatures, KNOWN };
