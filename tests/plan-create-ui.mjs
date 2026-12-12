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
