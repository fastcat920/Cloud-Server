#!/usr/bin/env python3
"""Start with isolated CLOUD_DESK_DATA; no requests to real cloud resources."""
import json,urllib.request,urllib.error,http.cookiejar,subprocess,tempfile,socket,time,os,hashlib,shutil
from pathlib import Path
root=Path(__file__).resolve().parents[1]
php=os.environ.get('PHP_BINARY',shutil.which('php') or 'php')
with tempfile.TemporaryDirectory(prefix='cloud-native-http-') as directory:
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 process=subprocess.Popen([php,'-S',f'127.0.0.1:{port}','-t',str(root),str(root/'tests/router.php')],env={**os.environ,'CLOUD_DESK_DATA':directory,'CLOUD_DESK_TEST':'1'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()));base=f'http://127.0.0.1:{port}/index.php?api='
 def call(action,data=None,token='',expected=200,binary=False):
  if action=='config.save' and data and data.get('id') and 'expected_token' not in data:
   data['expected_token']=next(v for v in call('overview')['data']['versions'] if v['id']==data['id'])['edit_token']
  request=urllib.request.Request(base+action,data=json.dumps(data).encode() if data is not None else None,headers={'Content-Type':'application/json','X-CSRF-Token':token})
  try:r=client.open(request)
  except urllib.error.HTTPError as error:r=error
  payload=r.read();assert r.code==expected,(action,r.code,payload)
  
  try:return payload if binary else json.loads(payload)
  except Exception:raise AssertionError((action,payload))
 try:
  for _ in range(60):
   try:boot=call('boot')['data'];break
   except OSError:time.sleep(.1)
  assert not boot['installed'];csrf=boot['csrf']
  call('setup',{'email':'owner@example.com','password':'native-password-123'},expected=419)
  call('setup',{'email':'owner@example.com','password':'native-password-123'},csrf)
  call('setup',{'email':'second@example.com','password':'native-password-123'},csrf,409)
  call('overview',expected=401)
  call('ssl.list',expected=401)
  call('login',{'email':'owner@example.com','password':'wrong'},csrf,401)
  call('login',{'email':'owner@example.com','password':'native-password-123'},csrf)
  csrf=call('boot')['data']['csrf'];overview=call('overview')['data'];assert len(overview['versions'])==1
  assert call('ssl.list')['data']['items']==[]
  for invalid_domain in ['127.0.0.1', '169.254.169.254', 'https://example.com', 'internal.local', 'example.com:8443']:
   call('ssl.add',{'domain':invalid_domain},csrf,422)
  assert call('ssl.list')['data']['items']==[]
  call('config.check',{'id':1},csrf,422)
  call('config.save',{'id':1,'content':{},'mode':'plain','expected_token':None},csrf,409)
  account_id=call('account.save',{'name':'Testing <script>','provider':'aliyun','enabled':True,'key':'fake-key','secret':'fake-secret'},csrf)['data']
  note='香港业务主账号\n用途：节点与存储\n<script>alert(1)</script>'
  call('account.save',{'id':account_id,'name':'Testing <script>','provider':'aliyun','enabled':True,'note':note},csrf)
  assert call('overview')['data']['accounts'][0]['note']==note
  call('account.save',{'id':account_id,'name':'Testing <script>','provider':'aliyun','enabled':True},csrf)
  assert call('overview')['data']['accounts'][0]['note']==note
  call('account.save',{'id':account_id,'name':'Testing <script>','provider':'aliyun','enabled':True,'note':'中'*2001},csrf,422)
  call('account.save',{'id':account_id,'name':'Testing <script>','provider':'aliyun','enabled':True,'note':''},csrf)
  assert call('overview')['data']['accounts'][0]['note']==''
  call('account.save',{'id':account_id,'name':'Testing <script>','provider':'aliyun','enabled':True,'note':note},csrf)
  overview=call('overview')['data'];assert 'credentials' not in overview['accounts'][0]
  assert 'fake-secret' not in Path(directory,'state.php').read_text()
  target_id=call('target.save',{'account_id':account_id,'name':'Test target','region':'cn-hangzhou','bucket':'test-bucket','key':'config.json','enabled':True},csrf)['data']
  call('account.delete',{'id':account_id},csrf,422)
  call('account.delete',{'id':account_id,'confirmed':False},csrf,422)
  call('account.delete',{'id':account_id,'confirmed':'Testing <script>'},csrf,422)
  call('account.delete',{'id':account_id,'confirmed':True},expected=419)
  call('account.delete',{'id':account_id,'confirmed':True},csrf,422)
  call('config.save',{'id':1,'content':{'domains':['not a url']},'mode':'plain'},csrf,422)
  version=call('config.save',{'id':1,'content':{'domains':['https://unit.test'],'config_version':1},'mode':'plain','summary':'native'},csrf)['data']
  preview=call('config.preview',{'id':version},csrf)['data'];assert preview['checksum']==hashlib.sha256(preview['payload'].encode()).hexdigest()
  clone=call('config.clone',{'id':1},csrf)['data'];assert clone==2
  call('config.settings',{'xor_key':'test-xor'},csrf)
  # Migrating the original signing identity must not alter XOR, publish, or leak secrets.
  keys=json.loads(subprocess.check_output([php,'-r',"$p=sodium_crypto_sign_keypair();echo json_encode(['signing_private'=>base64_encode(sodium_crypto_sign_secretkey($p)),'signing_public'=>base64_encode(sodium_crypto_sign_publickey($p))]);"]))
  before=call('backup',{},csrf,binary=True)
  call('config.signing.check',keys,expected=419)
  call('config.signing.check',{**keys,'signing_private':'not-base64'},csrf,422)
  other=json.loads(subprocess.check_output([php,'-r',"$p=sodium_crypto_sign_keypair();echo json_encode(['signing_public'=>base64_encode(sodium_crypto_sign_publickey($p))]);"]))
  call('config.signing.check',{**keys,**other},csrf,422)
  assert call('config.signing.check',keys,csrf)['data']=={'signing_public':keys['signing_public']}
  assert json.loads(call('backup',{},csrf,binary=True))['state']['settings']==json.loads(before)['state']['settings']
  call('config.signing.import',{**keys,'confirmed':False},csrf,422)
  call('config.signing.import',{**keys,'confirmed':True},csrf)
  migrated=json.loads(call('backup',{},csrf,binary=True))
  assert migrated['state']['settings']['xor_key']==json.loads(before)['state']['settings']['xor_key']
  assert migrated['state']['settings']['signing_public']==keys['signing_public']
  assert keys['signing_private'] not in Path(directory,'state.php').read_text()
  assert keys['signing_private'] not in json.dumps(call('overview')['data'])
  assert list(Path(directory,'backups').glob('before-restore-*.php'))
  encoded=subprocess.check_output([php,'-r',"require '_core/Store.php';require '_core/Security.php';require '_core/Configs.php';$s=new CloudDesk\\Store($argv[1]);$c=new CloudDesk\\Configs(new CloudDesk\\Security($s));echo $c->encode(['content'=>['test'=>true],'mode'=>'signed_xor_v2'],$s->read()['settings']);",directory],cwd=root)
  verify_code="$v=json_decode(stream_get_contents(STDIN),true);exit(sodium_crypto_sign_verify_detached(base64_decode($v['signature']),$v['payload'],base64_decode($argv[1])) ? 0 : 1);"
  subprocess.run([php,'-r',verify_code,keys['signing_public']],input=encoded,check=True)
  call('config.save',{'id':2,'content':{'domains':[]},'mode':'xor_base64'},csrf)
  assert call('config.preview',{'id':2},csrf)['data']['payload']
  backup=json.loads(call('backup',{},csrf,binary=True));assert backup['format']=='cloud-desk-v2'
  assert backup['state']['accounts'][0]['note']==note
  ports_rule={'account_id':account_id,'region':'cn-hangzhou','group':'sg-test','id':'','direction':'in','cidr':'0.0.0.0/0','protocol':'TCP','policy':'allow','port':'22,80，443,8000-9000,22','priority':'1','confirmed':True}
  call('security.rule.edit',{**ports_rule,'confirmed':False},csrf,422)
  call('security.rule.edit',{**ports_rule,'port':'22,invalid'},csrf,422)
  ports_result=call('security.rule.edit',ports_rule,csrf)['data']['results']
  assert [row['port'] for row in ports_result]==['22','80','443','8000-9000']
  assert all(row['status']=='success' for row in ports_result)
  servers=call('instances&account_id='+str(account_id)+'&region=cn-hangzhou')['data'];assert servers['total']==1
  assert servers['items'][0]['status_label']=='运行中' and servers['items'][0]['allowed_actions']==['stop','reboot']
  call('instance.action',{'account_id':account_id,'region':'cn-hangzhou','instance':'i-native-test','operation':'start','confirmed':True},csrf,422)
  refund={'account_id':account_id,'region':'cn-hangzhou','instance':'i-refund-test'}
  call('instance.refund.quote',refund,expected=419)
  refund_quote=call('instance.refund.quote',refund,csrf)['data']
  assert refund_quote['amount']==15 and refund_quote['currency']=='USD'
  refund_submit={**refund,'quote_token':refund_quote['token'],'confirmed':True}
  call('instance.refund.submit',{**refund_submit,'confirmed':False},csrf,422)
  call('instance.refund.submit',{**refund_submit,'region':'other-region'},csrf,422)
  assert call('instance.refund.submit',refund_submit,csrf)['data']['order_id']=='order-refund-test'
  call('instance.refund.submit',refund_submit,csrf,422)
  assert 'refund_quotes' not in call('overview')['data'] and 'refund_operations' not in call('overview')['data']
  call('instance.renew.submit',{'account_id':account_id,'region':'cn-hangzhou','instance':'i-native-test','months':1,'quote_token':'missing','confirmed':True},csrf,422)
  renewal={'account_id':account_id,'region':'cn-hangzhou','instance':'i-renew-test','months':1}
  quote=call('instance.renew.quote',renewal,csrf)['data']
  assert quote['amount']==20 and quote['currency']=='USD'
  submit={**renewal,'quote_token':quote['token'],'confirmed':True}
  call('instance.renew.submit',{**submit,'confirmed':False},csrf,422)
  call('instance.renew.submit',{**submit,'months':3},csrf,422)
  assert call('instance.renew.submit',submit,csrf)['data']['request_id']=='renew-test-success'
  call('instance.renew.submit',submit,csrf,422)
  call('instance.action',{'account_id':account_id,'region':'cn-hangzhou','instance':'i-native-test','operation':'stop','confirmed':False},csrf,422)
  call('instance.action',{'account_id':account_id,'region':'cn-hangzhou','instance':'i-native-test','operation':'stop','confirmed':True},csrf)
  call('plan.save',{'id':1,'name':'Legacy clients','clients':'1.x','template_id':1,'targets':[target_id]},csrf)
  result=call('config.publish',{'id':1,'targets':[target_id]},csrf)['data'];assert result[0]['status']=='success',result
  replacement=call('config.save',{'id':1,'content':{'domains':[],'unknown_legacy':True},'mode':'plain'},csrf)['data'];assert replacement!=1
  assert next(v for v in call('overview')['data']['versions'] if v['id']==1)['status']=='published'
  call('target.test',{'id':target_id},csrf)
  cf_id=call('account.save',{'name':'CF','provider':'cloudflare','enabled':True,'token':'test-token'},csrf)['data']
  assert call('cf.zones&account_id='+str(cf_id))['data']['result'][0]['id']=='test-zone'
  dns=call('dns.list&account_id='+str(account_id)+'&domain=example.com')['data'];assert dns['TotalCount']==1 and dns['TtlOptions']==[60,600,1800,3600]
  # Inline network provisioning is authenticated, resumable and does not create a server.
  network={'account_id':account_id,'region':'cn-hangzhou','mode':'new','zone':'zone-a','vpc_id':'','vpc_name':'Servers','vpc_cidr':'10.2.0.0/16','subnet_name':'Servers','subnet_cidr':'10.2.0.0/24','token':'a'*32}
  call('network.create',network,expected=419)
  catalog=call('network.catalog&account_id='+str(account_id)+'&region=cn-hangzhou')['data']
  assert len(catalog['subnets'])==1 and catalog['subnets'][0]['zone']=='zone-b'
  assert call('network.create',network,csrf)['data']['phase']=='wait_vpc'
  assert call('network.create',network,csrf)['data']['phase']=='wait_subnet'
  created=call('network.create',network,csrf)['data']
  assert created['phase']=='done'
  assert call('network.create',network,csrf)['data']['subnet_id']==created['subnet_id']
  assert len(call('network.catalog&account_id='+str(account_id)+'&region=cn-hangzhou')['data']['subnets'])==2
  call('network.create',{**network,'zone':'zone-b'},csrf,422)
  options={'account_id':account_id,'region':'cn-hangzhou','zone':'zone-a','type':'type-test','name':'test','image':'img-test','subnet':'vsw-test','vpc':'vpc-test','group':'sg-test','disk':50,'public_ip':'no','token':'test-token'}
  call('instance.quote',options,csrf,422)
  options.update(zone='zone-b',vpc='wrong-vpc')
  call('instance.quote',options,csrf,422)
  # Multipart restore verifies encrypted credentials are rewrapped, not copied under a wrong key.
  def multipart(action,fields,content):
   boundary='native-test-boundary';body=b''
   for name,value in fields.items():body+=('--'+boundary+'\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+(json.dumps(value) if isinstance(value,bool) else str(value))+'\r\n').encode()
   body+=('--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="backup.json"\r\nContent-Type: application/json\r\n\r\n').encode()+content+('\r\n--'+boundary+'--\r\n').encode()
   request=urllib.request.Request(base+action,data=body,headers={'Content-Type':'multipart/form-data; boundary='+boundary,'X-CSRF-Token':csrf})
   response=client.open(request);assert response.code==200;return json.loads(response.read())
  multipart('restore',{'confirmed':True},json.dumps(backup).encode())
  assert len(call('overview')['data']['accounts'])==1
  call('target.test',{'id':target_id},csrf)
  call('plan.save',{'id':1,'name':'Legacy clients','clients':'1.x','template_id':1,'targets':[target_id]},csrf)
  call('config.publish',{'id':1,'targets':[target_id]},csrf)
  schema={'type':'object','properties':{'api_url':{'type':'string'},'new_flag':{'type':'boolean','default':True}},'required':['api_url'],'additionalProperties':True}
  template=call('template.save',{'name':'Client 2 structure','schema':schema},csrf)['data']
  duplicate=call('target.save',{'account_id':account_id,'name':'Alias path','region':'cn-hangzhou','bucket':'test-bucket','key':'config.json','enabled':True},csrf)['data']
  call('plan.save',{'name':'Conflict','template_id':template,'targets':[duplicate]},csrf,422)
  target2=call('target.save',{'account_id':account_id,'name':'Client 2 file','region':'cn-hangzhou','bucket':'test-bucket','key':'v2/config.json','enabled':True},csrf)['data']
  plan2=call('plan.save',{'name':'Client 2','clients':'>=2.0','template_id':template,'targets':[target2]},csrf)['data']
  call('config.save',{'plan_id':plan2,'template_id':template,'content':{'new_flag':True},'mode':'plain'},csrf,422)
  derived=call('config.clone',{'id':1,'plan_id':plan2},csrf)['data'];derived_row=next(v for v in call('overview')['data']['versions'] if v['id']==derived);assert derived_row['plan_id']==plan2 and derived_row['schema']==next(v for v in call('overview')['data']['versions'] if v['id']==1)['schema']
  v2=call('config.save',{'plan_id':plan2,'template_id':template,'content':{'api_url':'https://v2.example.com','future_unknown':{'x':1},'config_version':'client-two'},'mode':'plain'},csrf)['data']
  row=next(v for v in call('overview')['data']['versions'] if v['id']==v2)
  assert row['content']['config_version']=='client-two'
  assert 'new_flag' not in row['content'] and 'domains' not in row['content'] and row['content']['future_unknown']=={'x':1}
  call('config.publish',{'id':v2,'targets':[target_id]},csrf,422)
  assert call('config.publish',{'id':v2,'targets':[target2]},csrf)['data'][0]['status']=='success'
  revised=call('config.save',{'id':v2,'content':{'api_url':'https://v2.example.com','future_unknown':{'x':2},'config_version':'client-two'},'mode':'plain'},csrf)['data'];assert revised!=v2
  old=next(v for v in call('overview')['data']['versions'] if v['id']==v2);assert old['content']['future_unknown']['x']==1 and old['schema']==schema
  assert call('config.diff',{'id':revised,'from':v2},csrf)['data'][0]['path']=='$.future_unknown.x'
  rollback=call('config.clone',{'id':v2},csrf)['data'];assert call('config.publish',{'id':rollback,'targets':[target2]},csrf)['data'][0]['status']=='success'
  all_versions=call('overview')['data']['versions'];assert next(v for v in all_versions if v['id']==1)['status']=='published'
  new_backup=call('backup',{},csrf,binary=True);multipart('restore',{'confirmed':True},new_backup)
  restored=call('overview')['data'];assert len(restored['plans'])==2 and len(restored['templates'])==2
  # Revision-local deletion and ordering survive storage and cloning without changing templates/history.
  before=call('overview')['data']
  source=next(v for v in before['versions'] if v['id']==v2)
  edited_schema=json.loads(json.dumps(source['schema']))
  edited_schema['properties'].pop('api_url',None)
  edited_schema['required']=[k for k in edited_schema.get('required',[]) if k!='api_url']
  edited_content={k:v for k,v in source['content'].items() if k!='api_url'}
  ordering={'[]':list(reversed(list(edited_content)))}
  edited=call('config.save',{'id':v2,'content':edited_content,'schema':edited_schema,'field_order':ordering,'mode':'plain'},csrf)['data']
  after=call('overview')['data'];row=next(v for v in after['versions'] if v['id']==edited)
  assert 'api_url' not in row['content'] and 'api_url' not in row['schema']['properties'] and 'api_url' not in row['schema']['required']
  assert row['field_order']==ordering
  output=call('config.preview',{'id':edited},csrf)['data']['payload']
  assert list(json.loads(output))==ordering['[]']
  assert call('config.preview',{'id':v2},csrf)['data']['checksum']==hashlib.sha256(call('config.preview',{'id':v2},csrf)['data']['payload'].encode()).hexdigest()
  assert after['templates']==before['templates']
  if edited!=v2:assert next(v for v in after['versions'] if v['id']==v2)==source
  copy=call('config.clone',{'id':edited},csrf)['data']
  cloned=next(v for v in call('overview')['data']['versions'] if v['id']==copy)
  assert cloned['schema']==edited_schema and cloned['field_order']==ordering
  call('config.save',{'id':edited,'content':edited_content,'mode':'plain','field_order':{'bad':['x']}},csrf,422)
  call('config.save',{'id':edited,'content':edited_content,'mode':'plain','schema':{'type':'object','properties':{},'unsupported':True}},csrf,422)
  # A stale edit token must reject a second writer, without overwriting the draft.
  stale=next(v for v in call('overview')['data']['versions'] if v['id']==edited)['edit_token']
  call('config.save',{'id':edited,'content':edited_content,'mode':'plain','summary':'writer one'},csrf)
  call('config.save',{'id':edited,'content':edited_content,'mode':'plain','summary':'writer two','expected_token':stale},csrf,409)
  assert next(v for v in call('overview')['data']['versions'] if v['id']==edited)['summary']=='writer one'
  # Invalid backup must not replace anything; successful restores create protected local snapshots.
  current=call('overview')['data']
  exported=json.loads(call('backup',{},csrf,binary=True))
  exported['state']['plans'][0]['template_id']=999999
  try:multipart('restore',{'confirmed':True},json.dumps(exported).encode());raise AssertionError('Invalid backup accepted')
  except urllib.error.HTTPError as error:assert error.code==422
  assert call('overview')['data']['versions']==current['versions']
  protected=list(Path(directory,'backups').glob('*.php'));assert protected
  local=json.loads(call('backup.local',{'name':protected[0].name},csrf,binary=True));assert local['format']=='cloud-desk-v2' and local['key']
  call('backup.local',{'name':'../key.php'},csrf,422)
  assert all(p.read_text().startswith('<?php http_response_code(404); exit; ?>') and p.stat().st_mode & 0o077==0 for p in protected)
  overview=call('overview')['data'];assert all('frozen' not in job for job in overview['publications'])
  latest=max((job for job in overview['publications'] if job['target_id']==target2),key=lambda job:job['id'])
  assert call('config.retry',{'id':latest['id']},csrf)['data'][0]['status']=='success'
  unused=call('template.save',{'name':'Unused delete test','schema':{'type':'object','properties':{}}},csrf)['data']
  call('template.delete',{'id':unused,'confirmed':False},csrf,422)
  call('template.delete',{'id':unused,'confirmed':True},csrf)
  assert all(t['id']!=unused for t in call('overview')['data']['templates'])
  builtin=next(t for t in call('overview')['data']['templates'] if t.get('builtin'))
  call('template.delete',{'id':builtin['id'],'confirmed':True},csrf,409)
  call('template.delete',{'id':template,'confirmed':True},csrf,409)
  assert any(t['id']==template for t in call('overview')['data']['templates'])
  print('PASS: unused template deletion, confirmation, built-in and reference protection')
  print('PASS: stale edit conflict, invalid restore refusal and guarded pre-restore snapshots')
  print('PASS: revision-local deletion, required removal, persisted order, clone preservation and shared-template isolation')
  print('PASS: independent client plans, immutable schemas and published revisions, missing/new/unknown fields, address isolation, diff and rollback publication')
  call('password',{'old':'native-password-123','password':'new-native-password-456'},csrf)
  call('overview',expected=401)
  call('login',{'email':'owner@example.com','password':'new-native-password-456'},csrf)
  call('logout',{},csrf);call('overview',expected=401)
  # All persisted sensitive files execute as a 404 guard, rather than raw JSON.
  assert Path(directory,'state.php').read_text().startswith('<?php http_response_code(404); exit; ?>')
  with socket.socket() as sock:sock.bind(('127.0.0.1',0));guard_port=sock.getsockname()[1]
  guard_server=subprocess.Popen([php,'-S',f'127.0.0.1:{guard_port}','-t',directory],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  try:
   for _ in range(40):
    try:
     response=urllib.request.urlopen(f'http://127.0.0.1:{guard_port}/key.php');assert response.read()==b'';break
    except OSError:time.sleep(.05)
   for sensitive in ['state.php','lock.php']:
    try:response=urllib.request.urlopen(f'http://127.0.0.1:{guard_port}/'+sensitive)
    except urllib.error.HTTPError as error:response=error
    assert response.code==404 and response.read()==b'',sensitive
  finally:guard_server.terminate();guard_server.wait()
  print('PASS: first setup, CSRF, session login/rotation/logout, authorization, encrypted credentials, reference protection, versioning, preview, backup, password revocation')
 finally:process.terminate();process.wait()
