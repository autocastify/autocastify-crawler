/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */

/**
 * 「웹 렌즈로 보정」 단추가 부모(하이브)에게 보내는 글을 만드는 함수다.
 * 🔴 앱 화면(`ui-page.ts`)에 그대로 들어가는 **순수 JS 글**이라 TS가 아니라 문자열로 둔다 — 시험이 같은 글을 `new Function`으로 돌려
 * 계약(하이브 docs/design-apps.md §2.2)을 지키는지 본다.
 *
 * 계약: type `hive.open-web-lens` · url은 http(s)만 · highlights 최대 30개 · 선택자 1~200자(넘으면 하이브가 버리니 앱이 미리 거른다)
 * · label 60자 · context 300자. 행(row)·다음 쪽(next)을 먼저 싣고 칸(field)은 앞에서부터 자른다.
 */
export const LENS_LIMITS = { highlights: 30, selector: 200, label: 60, context: 300 } as const;

export const LENS_JS = `
function buildLensMessage(name,config){
  var MAX=${LENS_LIMITS.highlights},SEL=${LENS_LIMITS.selector},LAB=${LENS_LIMITS.label},CTX=${LENS_LIMITS.context};
  if(!config||typeof config.url!=='string'||!/^https?:\\/\\//.test(config.url))return null;
  var okSel=function(s){return typeof s==='string'&&s.trim().length>0&&s.trim().length<=SEL&&s.trim()!=='THIS'};
  var head=[],fields=[];
  var walk=function(list){(list||[]).forEach(function(s){
    if(okSel(s.selector))fields.push({selector:s.selector.trim(),label:String(s.dataName||s.dataKey||'').slice(0,LAB),kind:'field'});
    walk(s.extractionSpecs)})};
  (config.collectionConfigs||[]).forEach(function(cc){
    if(okSel(cc.selector))head.push({selector:cc.selector.trim(),label:String(cc.dataName||cc.dataKey||'').slice(0,LAB),kind:'row'});
    if(cc.paginationSpec&&okSel(cc.paginationSpec.selector))head.push({selector:cc.paginationSpec.selector.trim(),label:'다음 쪽',kind:'next'});
    walk(cc.extractionSpecs)});
  var highlights=head.concat(fields).slice(0,MAX);
  var title=config.title?String(config.title):name;
  var tail='을 고친다 — 고친 뒤 save_config로 저장하고 시험 수집으로 확인';
  var ctx='웹수집기 설정 '+name+' «'+title+'»'+tail;
  if(ctx.length>CTX){var room=CTX-('웹수집기 설정 '+name+' «»'+tail).length;ctx='웹수집기 설정 '+name+' «'+title.slice(0,Math.max(0,room))+'»'+tail}
  return {type:'hive.open-web-lens',url:config.url,context:ctx.slice(0,CTX),highlights:highlights};
}
function openLens(name,config){
  var m=buildLensMessage(name,config);
  if(m)window.parent.postMessage(m,'*');
  return m;
}
`;
