import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../assets/app.js',import.meta.url),'utf8');
const fragment=source.slice(source.indexOf('  "instance.refund":'),source.indexOf('  "instance.action":'));
for(const fail of [false,true]){
  const calls=[];let options,callback;
  const sandbox={ctx:()=>({account:1,region:'region'}),e:v=>String(v).replaceAll('<','&lt;'),toast(){},queryResources:async()=>{},modal(...args){options=args;callback=args[3];},api:async(action,data)=>{
    calls.push({action,data});
    if(action==='instance.refund.quote')return {token:'quote-token',instance:'test',name:'<test>',amount:15,currency:'USD',status:'运行中',impact:'影响说明'};
    if(fail)throw Error('请核对云端订单');
    return {order_id:'order'};
  }};
  vm.createContext(sandbox);
  const actions=vm.runInContext('({'+fragment+'})',sandbox);
  await actions['instance.refund']({id:'test'});
  assert.equal(calls.length,1,'Opening dialog must only quote');
  assert.equal(options[4],'确认退订退款');assert.equal(options[5],true);
  assert.match(options[2],/15 USD/);assert.match(options[2],/&lt;test>/);
  const error={textContent:''},btn={textContent:''};
  const result=await callback(null,{querySelector:s=>s==='.dialog-error'?error:btn});
  assert.equal(calls.length,2);assert.equal(calls[1].data.confirmed,true);assert.equal(calls[1].data.quote_token,'quote-token');
  if(fail){assert.equal(result,false);assert.equal(btn.textContent,'关闭');assert.equal(error.textContent,'请核对云端订单');}
  await callback(null,{});
  assert.equal(calls.length,2,'Dialog submit must never retry uncertain or successful operation');
}
assert.match(source,/r\.allowed_actions\?\.includes\("start"\)/);
assert.match(source,/disabled title="当前状态不支持开机"/);
assert.match(source,/badge\(r.status_label/);
console.log('PASS: refund quote-before-confirm, red confirmation, cloud amount, explicit consent, no retry after error, disabled state actions');
