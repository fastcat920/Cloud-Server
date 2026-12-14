import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const src=await readFile(new URL('../assets/app.js',import.meta.url),'utf8');
const fragment=src.slice(src.indexOf('  "plan.edit": (d)'),src.indexOf('  "template.delete":'));
for(const creation of ['copy','template']){
 let submit;const calls=[];
 const source={id:9,revision:2,template_id:3};
 const sandbox={state:{versions:[],plans:[],targets:[],templates:[{id:3,schema:{default:{domains:['example']}}}]},currentVersion:()=>source,field:()=>'',select:()=>'',check:()=>'',modal:(_t,_d,_b,fn)=>submit=fn,document:{querySelector:()=>({elements:{creation:{addEventListener(){}}}})},api:async(action,data)=>{calls.push({action,data});return 12;},refresh:async()=>{},structuredClone,planId:0,configId:0};
 vm.createContext(sandbox);const actions=vm.runInContext('({'+fragment+'})',sandbox);
 actions['plan.edit']({});await submit(new Map([['creation',creation],['name','New'],['template_id','3']]));
 assert.equal(calls[0].action,'plan.save');
 assert.equal(calls[1].action,creation==='copy'?'config.clone':'config.save');
 assert.equal(calls[1].data.plan_id,12);
 if(creation==='copy')assert.equal(calls[1].data.id,9);
 else assert.equal(calls[1].data.content.domains[0],'example');
}
console.log('PASS: plan creation sources create matching independent first drafts');

const draftActions = src.slice(src.indexOf('  "config.fromtemplate":'), src.indexOf('  "config.clone":'));
const base = {template_id:1, content:{_comment_gateways:['old']}, schema:{type:'object',properties:{_comment_gateways:{type:'array'}}},field_order:{'[]':['_comment_gateways']}};
const target = {id:2,schema:{default:{_comment_gateways:'说明'},properties:{_comment_gateways:{type:'string'}}}};
let saved;
const context = {state:{templates:[{id:1},target]},currentVersion:()=>base,activePlan:()=>({template_id:2}),planId:1,configId:1,refresh:async()=>{},api:async(_,data)=>{saved=data;return 3;}};
const drafts = vm.runInNewContext('const actions={'+draftActions+'}; actions',context);
await drafts['config.new']();
assert.equal(saved.template_id,1);
assert.equal(saved.schema,base.schema);
assert.equal(saved.content,base.content);
assert.equal(saved.field_order,base.field_order);
await drafts['config.fromtemplate']();
assert.equal(saved.template_id,2);
assert.equal(saved.content._comment_gateways,'说明');
assert.equal(saved.schema,undefined);
console.log('PASS: new drafts keep revision schema and fresh drafts use template defaults');
