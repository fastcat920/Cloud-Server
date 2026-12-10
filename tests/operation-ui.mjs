import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {confirm} from '../assets/ui.js';

let submitHandler,closed=false,callbackValue,submitted=false;
const error={textContent:'',innerHTML:''};
const dialog={open:false,innerHTML:'',classList:{toggle(){}},querySelector(selector){
  if(selector==='form')return {addEventListener(event,handler){submitHandler=handler;}};
  if(selector==='.dialog-error')return error;
  return null;
},showModal(){this.open=true;},close(){closed=true;}};
globalThis.document={querySelector(){return dialog;}};
const OriginalFormData=globalThis.FormData;
globalThis.FormData=class {};
try {
  confirm('删除','影响说明','<resource>',async value=>{submitted=true;callbackValue=value;});
  assert.equal(submitted,false);
  assert.doesNotMatch(dialog.innerHTML,/<input|<textarea|<select/);
  assert.match(dialog.innerHTML,/&lt;resource&gt;/);
  assert.match(dialog.innerHTML,/确认操作/);
  const btn={disabled:false};
  await submitHandler({preventDefault(){},submitter:btn,target:{}});
  assert.equal(callbackValue,true);
  assert.equal(closed,true);
  assert.equal(btn.disabled,false);
}finally{globalThis.FormData=OriginalFormData;}

const app=await readFile(new URL('../assets/app.js',import.meta.url),'utf8');
const start=app.indexOf('async function loadServerRegions(');
const end=app.indexOf('\nfunction resourceControls',start);
const source=app.slice(start,end);
const context={account:1,region:'zero'};
const original=[{id:'zero',name:'Zero'},{id:'many',name:'Many'},{id:'one',name:'One'}];
const options=original.map(row=>({value:row.id,textContent:row.name}));
const select={tagName:'SELECT',options,value:'zero',append(){throw new Error('Region options must not be reordered');}};
const sandbox={route:'servers',ctx:()=>context,render(){},document:{querySelector:()=>select},api:async(action,data)=>{
  if(action==='regions')return original.map(row=>({...row}));
  if(data.region==='many'){await new Promise(resolve=>setTimeout(resolve,10));return 30;}
  if(data.region==='one')return 1;
  return 0;
}};
vm.createContext(sandbox);
await vm.runInContext(source+'\nloadServerRegions(ctx());',sandbox);
assert.deepEqual(Array.from(context.regionScan.options,row=>row.id),['zero','many','one']);
assert.equal(select.value,'zero');
assert.match(options[0].textContent,/0 台/);
assert.match(options[1].textContent,/30 台/);
assert.match(options[2].textContent,/1 台/);
for(const file of ['app.js','notifications.js','ui.js']){
  const text=await readFile(new URL('../assets/'+file,import.meta.url),'utf8');
  assert.doesNotMatch(text,/field\(\s*["']confirmation["']/);
  assert.doesNotMatch(text,/输入「[^\n]*确认/);
}
console.log('PASS: button-only confirmation, explicit callback consent, escaped target, stable region ordering and selected region during asynchronous counts');
