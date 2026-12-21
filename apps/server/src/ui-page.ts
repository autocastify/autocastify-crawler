/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */

import { LENS_JS } from './lens-message.js';

/**
 * 앱 화면(`GET /`)이다 — 설정 목록, 설정 하나의 선택자·칸·최근 결과, 「시험 수집」 단추.
 * 🔴 요청 주소는 전부 **상대 경로**다(`ui/…`·`v1/…`) — 하이브가 `/apps/<id>/` 접두를 떼고 넘기므로 `/`로 시작하면 길을 잃는다.
 * 설정을 손으로 고치는 편집기는 없다 — 보정은 웹 렌즈가 한다. 값은 모두 `textContent`로 넣는다(남의 페이지 내용이라 HTML로 해석하지 않는다).
 */
export const UI_PAGE = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>웹수집기</title>
<style>
:root{color-scheme:light dark;--b:#8884;--mut:#888}
body{font:14px/1.5 system-ui,sans-serif;margin:0;padding:16px;max-width:1100px}
h1{font-size:18px;margin:0 0 12px}h2{font-size:15px;margin:16px 0 6px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid var(--b);padding:4px 8px;text-align:left;vertical-align:top;font-size:13px}
tr.row{cursor:pointer}tr.row:hover{background:#8881}
button{font:inherit;padding:4px 12px;cursor:pointer}
.mut{color:var(--mut)}.err{color:#d33}.ok{color:#2a8}
pre{background:#8881;padding:8px;overflow:auto;font-size:12px}
</style></head><body>
<h1>웹수집기</h1>
<div id="list"></div>
<div id="detail"></div>
<script>
${LENS_JS}
const $=(id)=>document.getElementById(id);
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined&&text!==null)e.textContent=String(text);if(cls)e.className=cls;return e};
const j=async(path,init)=>{const r=await fetch(path,init);const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.message||b.error||('HTTP '+r.status));return b};
const when=(t)=>t?new Date(t).toLocaleString():'-';
function table(headers,rows){const t=el('table');const h=el('tr');headers.forEach((x)=>h.append(el('th',x)));t.append(h);rows.forEach((r)=>{const tr=el('tr');r.forEach((c)=>tr.append(el('td',c)));t.append(tr)});return t}
function failureText(f){return f?f.kind+' — '+f.message+(f.hint?' ('+f.hint+')':''):''}
async function loadList(){
  const box=$('list');box.replaceChildren(el('p','불러오는 중…','mut'));
  try{
    const {configs}=await j('ui/overview');
    if(configs.length===0){box.replaceChildren(el('p','저장된 수집 설정이 없다. 설정은 웹 렌즈로 만들고 저장한다. 고칠 때도 렌즈에서 틀린 자리를 짚어 세션에 보내면 세션이 선택자를 고친다.','mut'));return}
    const t=el('table');const h=el('tr');['이름','대상 주소','마지막 수집','행 수','마지막 실패 까닭'].forEach((x)=>h.append(el('th',x)));t.append(h);
    configs.forEach((c)=>{const tr=el('tr',undefined,'row');
      tr.append(el('td',c.title?c.name+' · '+c.title:c.name),el('td',c.url),el('td',when(c.lastRunAt)+(c.running?' (도는 중)':'')),el('td',c.rowCount===null?'-':c.rowCount),el('td',failureText(c.lastFailure),c.lastFailure?'err':'mut'));
      tr.onclick=()=>openConfig(c.name);t.append(tr)});
    box.replaceChildren(t);
  }catch(e){box.replaceChildren(el('p','목록을 못 읽었다: '+e.message,'err'))}
}
function resultView(summary){
  const w=el('div');w.append(el('p','행 수 '+summary.totalRowCount+(summary.quality&&!summary.quality.ok?' · 품질 점검 실패':''),'mut'));
  (summary.collections||[]).forEach((c)=>{w.append(el('h2',c.dataName+' ('+c.rowCount+'행)'));const hs=c.headers.length?c.headers:Object.keys(c.head[0]||{});
    w.append(table(hs,c.head.map((r)=>hs.map((k)=>r[k]===undefined||r[k]===null?'':typeof r[k]==='object'?JSON.stringify(r[k]):r[k]))))});
  return w}
function specs(list,depth){return (list||[]).flatMap((s)=>[[('\\u3000'.repeat(depth))+(s.dataName||s.dataKey),s.dataKey,s.selector,s.contentType||'',s.dataType||''],...specs(s.extractionSpecs,depth+1)])}
let current=null;
function lensButton(name,config){const b=el('button','웹 렌즈로 보정');b.onclick=()=>openLens(name,config);return b}
async function openConfig(name){
  const box=$('detail');box.replaceChildren(el('p','불러오는 중…','mut'));
  try{
    const d=await j('ui/configs/'+encodeURIComponent(name));const c=d.config;current={name,config:c};
    const w=el('div');w.append(el('h2','설정: '+d.name+(c.title?' · '+c.title:'')),el('p',c.url,'mut'));
    (c.collectionConfigs||[]).forEach((cc)=>{w.append(el('p','묶음 '+(cc.dataName||cc.dataKey)+' — 선택자 '+cc.selector));
      w.append(table(['칸','키','선택자','내용','형'],specs(cc.extractionSpecs,0)))});
    w.append(el('h2','최근 결과'));
    w.append(d.lastResult?el('div'):el('p','아직 성공한 수집이 없다.','mut'));
    if(d.lastResult){const r=resultView(d.lastResult.summary);r.prepend(el('p',when(d.lastResult.finishedAt),'mut'));w.lastChild.replaceWith(r)}
    w.append(el('h2','수집 PC'),el('p','Chrome이 도는 PC(하이브 워커). 비우면 하이브 서버(메인 워커)의 Chrome으로 돈다. 설정·결과·받은 파일은 어느 PC든 하이브 서버에 남는다.','mut'));
    let workers=null;try{workers=(await j('ui/workers')).workers}catch(e){workers=null}
    const pc=workers?el('select'):el('input');
    if(workers){
      pc.append(new Option('메인 워커(비움)',''));
      let known=false;
      workers.filter((x)=>!x.main).forEach((x)=>{
        const why=!x.connected?'끊김':(x.chromeKnown&&!x.hasChrome?'Chrome 없음':'');
        const o=new Option(x.name+(why?' — '+why:''),x.id);o.disabled=why!=='';pc.append(o);
        if(c.worker===x.id||c.worker===x.name)known=true;
      });
      // 저장된 값이 목록에 없으면(이름으로 저장됨·사라진 PC) 그대로 보이게 둔다.
      if(c.worker&&!known){pc.append(new Option(c.worker+' (목록에 없음)',c.worker))}
      const hit=[...pc.options].find((o)=>o.value===c.worker)||[...pc.options].find((o)=>o.text.split(' — ')[0]===c.worker);
      pc.value=hit?hit.value:'';
    }else{pc.value=c.worker||'';pc.placeholder='비우면 메인 워커'}
    const pcSave=el('button','저장');const pcMsg=el('span',undefined,'mut');
    pcSave.onclick=async()=>{pcSave.disabled=true;try{await j('ui/configs/'+encodeURIComponent(name)+'/worker',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({worker:pc.value})});pcMsg.className='ok';pcMsg.textContent=' 저장했다';c.worker=pc.value.trim()||undefined}catch(e){pcMsg.className='err';pcMsg.textContent=' '+e.message}pcSave.disabled=false};
    w.append(pc,' ',pcSave,pcMsg);
    const btn=el('button','시험 수집');const out=el('div');
    btn.onclick=()=>tryCollect(name,btn,out);
    w.append(el('h2','시험 수집'),el('p','저장된 설정으로 한 번 돌려 결과 앞 몇 행을 본다. 틀린 곳은 「웹 렌즈로 보정」으로 렌즈를 열어 그 자리를 짚어 세션에 보내면, 세션이 선택자를 고쳐 시험하고 저장한다. 이 화면에서 선택자를 직접 고치지는 않는다.','mut'),btn,' ',lensButton(name,c),out);
    box.replaceChildren(w);
  }catch(e){box.replaceChildren(el('p','설정을 못 열었다: '+e.message,'err'))}
}
async function tryCollect(name,btn,out){
  btn.disabled=true;out.replaceChildren(el('p','수집 중…','mut'));
  try{
    const {id}=await j('v1/crawls/saved',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({configName:name})});
    for(let i=0;i<600;i++){
      await new Promise((r)=>setTimeout(r,1000));
      const v=await j('v1/crawls/'+encodeURIComponent(id));
      if(v.state==='done'){out.replaceChildren(el('p','끝났다','ok'),v.summary?resultView(v.summary):el('p','결과가 없다','mut'));break}
      if(v.state==='failed'){out.replaceChildren(el('p','실패: '+(v.failureKind||'error')+' — '+(v.error||''),'err'),...(current&&current.name===name?[lensButton(name,current.config)]:[]));break}
      if(i===599)out.replaceChildren(el('p','시간이 지나도 안 끝났다. 작업 '+id,'err'));
    }
  }catch(e){out.replaceChildren(el('p','시험 수집을 못 냈다: '+e.message,'err'))}
  btn.disabled=false;loadList();
}
loadList();
</script></body></html>
`;
