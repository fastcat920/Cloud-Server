<?php

declare(strict_types=1);
foreach (['Store','Security','Cloud','Api'] as $file) require_once __DIR__.'/../_core/'.$file.'.php';
use CloudDesk\{Store,Security,Cloud,Http};
function portsOk(bool $v,string $m):void {if(!$v)throw new RuntimeException($m);}
function portsRefuse(callable $f):void {try{$f();}catch(RuntimeException $e){return;}throw new RuntimeException('Invalid ports accepted');}
$dir=sys_get_temp_dir().'/cloud-ports-'.bin2hex(random_bytes(6));$store=new Store($dir);$security=new Security($store);$cloud=new Cloud($security);
$a=['id'=>1,'enabled'=>true,'credentials'=>['key'=>$security->encrypt('test'),'secret'=>$security->encrypt('test')]];
$rule=['id'=>'','direction'=>'in','cidr'=>'0.0.0.0/0','protocol'=>'TCP','policy'=>'allow','port'=>'22,80，443, 8000 - 9000,22,080','version'=>'1','description'=>'test','priority'=>'1'];
try {
    portsOk(Cloud::securityPorts($rule['port'])===['22','80','443','8000-9000'],'Normalize and deduplicate');
    foreach(['','0','65536','80,','22,no','90-80','22,,80','1-65536',implode(',',range(1,51))] as $invalid) portsRefuse(fn()=>Cloud::securityPorts($invalid));
    foreach(['aliyun','tencent'] as $provider){
        $a['provider']=$provider;$calls=[];$failAt=0;
        Http::$transport=function($method,$url,$headers,$body)use($provider,&$calls,&$failAt){
            if($provider==='aliyun'){parse_str($body,$params);$action=$params['Action'];}else{$params=json_decode($body,true);$action=$headers['X-TC-Action'];}
            $calls[]=[$action,$params];
            if($failAt && count($calls)===$failAt)throw new RuntimeException('simulated timeout');
            $r=['RequestId'=>'test'];return ['status'=>200,'body'=>json_encode($provider==='aliyun'?$r:['Response'=>$r])];
        };
        $r=$cloud->editSecurityRule($a,'region','sg-test',$rule);
        portsOk(array_column($r['results'],'port')===['22','80','443','8000-9000'],'All port results');
        if($provider==='aliyun'){
            portsOk(count($calls)===4 && array_column(array_column($calls,1),'PortRange')===['22/22','80/80','443/443','8000/9000'],'Ali split requests');
            $calls=[];$failAt=2;$partial=$cloud->editSecurityRule($a,'region','sg-test',$rule);
            portsOk(count($calls)===2 && array_column($partial['results'],'status')===['success','unconfirmed','skipped','skipped'],'Partial failure must stop, preserve successes and never retry');$failAt=0;
        }else{
            portsOk(count($calls)===1,'Tencent batch single request');
            $set=$calls[0][1]['SecurityGroupPolicySet'];
            portsOk($set['Version']==='1' && !isset($set['Egress']) && array_column($set['Ingress'],'Port')===['22','80','443','8000-9000'],'Tencent batch ports and direction');
            $calls=[];$failAt=1;$partial=$cloud->editSecurityRule($a,'region','sg-test',$rule);
            portsOk(count($calls)===1 && array_column($partial['results'],'status')===array_fill(0,4,'unconfirmed'),'Tencent batch timeout must not retry');$failAt=0;
            foreach($set['Ingress'] as $p)portsOk(!isset($p['PolicyIndex']),'New policies must not replace existing indices');
        }
        $calls=[];portsRefuse(fn()=>$cloud->editSecurityRule($a,'region','sg-test',array_replace($rule,['port'=>'22,invalid'])));portsOk(!$calls,'Validate all ports before writes');
        portsRefuse(fn()=>$cloud->editSecurityRule($a,'region','sg-test',array_replace($rule,['id'=>$provider==='aliyun'?'sgr-test':'0'])));portsOk(!$calls,'Do not split edits');
        $r=$cloud->editSecurityRule($a,'region','sg-test',array_replace($rule,['protocol'=>'ALL','port'=>'garbage']));portsOk(count($calls)===1,'Ignore ports for ALL');
    }
    echo "PASS: multi-port validation, deduplication, provider batch mapping, edit protection, partial failure and ALL protocol\n";
}finally{Http::$transport=null;foreach(glob($dir.'/*')?:[] as $f)if(is_file($f))unlink($f);rmdir($dir);}
