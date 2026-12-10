<?php

declare(strict_types=1);
foreach (['Store','Security','Cloud','Api'] as $file) require_once __DIR__.'/../_core/'.$file.'.php';
use CloudDesk\{Store,Security,Cloud,Http,Refunds};
function refundOk(bool $v,string $m): void {if (!$v) throw new RuntimeException($m);}
function refundRefuses(callable $fn,string $m): void {try {$fn();}catch(RuntimeException $e){return;}throw new RuntimeException($m);}
$dir=sys_get_temp_dir().'/cloud-refunds-'.bin2hex(random_bytes(8));
$store=new Store($dir);$security=new Security($store);$cloud=new Cloud($security);$refunds=new Refunds($cloud,$store);
$account=['id'=>1,'name'=>'test','enabled'=>true,'site'=>'international','credentials'=>['key'=>$security->encrypt('test-key'),'secret'=>$security->encrypt('test-secret')]];
try {
    foreach (['aliyun','tencent','ucloud'] as $provider) {
        $account['provider']=$provider;
        $status='Running';$paid=true;$amount=12.34;$currency='USD';$writes=0;$timeout=false;$wrongId=false;
        Http::$transport=function($method,$url,$headers,$body) use($provider,&$status,&$paid,&$amount,&$currency,&$writes,&$timeout,&$wrongId) {
            if ($provider==='aliyun') {parse_str(parse_url($url,PHP_URL_QUERY) ?? '',$params);parse_str($body,$post);$params=$post+$params;$action=$params['Action'];}
            elseif ($provider==='tencent') {$params=json_decode($body,true);$action=$headers['X-TC-Action'];}
            else {parse_str(parse_url($url,PHP_URL_QUERY) ?? '',$params);$action=$params['Action'];}
            $id=$wrongId ? 'another' : 'test';
            $row=['InstanceId'=>$id,'UHostId'=>$id,'InstanceName'=>'Test','Status'=>$status,'InstanceState'=>strtoupper($status),'State'=>$status,'InstanceChargeType'=>$paid ? ($provider==='aliyun'?'PrePaid':'PREPAID') : 'POSTPAID_BY_HOUR'];
            if (in_array($action,['DescribeInstances','DescribeUHostInstance'],true)) $r=match($provider){'aliyun'=>['Instances'=>['Instance'=>[$row]]],'tencent'=>['InstanceSet'=>[$row]],default=>['RetCode'=>0,'UHostSet'=>[$row]]};
            elseif ($action==='InquiryPriceRefundInstance') $r=['Success'=>true,'Data'=>['InstanceId'=>'test','RefundAmount'=>$amount,'Currency'=>$currency]];
            elseif ($action==='InquiryPriceTerminateInstances') {refundOk($params===['InstanceIds'=>['test']],'Refund quote must query only selected instance');$r=['InstanceRefundsSet'=>[['InstanceId'=>'test','Refunds'=>$amount,'PriceDetail'=>'test quote']]];}
            else {
                $writes++;
                if ($action==='RefundInstance') refundOk($params['ImmediatelyRelease']==='1' && $params['ProductCode']==='ecs' && $params['ProductType']==='' && strlen($params['ClientToken'])===48,'Ali refund parameters');
                if ($action==='TerminateInstances') refundOk($params===['InstanceIds'=>['test'],'ReleaseAddress'=>false,'ReleasePrepaidDataDisks'=>false],'TC must preserve independent disks and EIP');
                if ($timeout) throw new RuntimeException('simulated timeout');
                $r=['Success'=>true,'Data'=>['OrderId'=>'order-test']];
            }
            $r['RequestId']='mock-request';if ($provider==='ucloud') $r['RetCode']=0;
            return ['status'=>200,'body'=>json_encode($provider==='tencent'?['Response'=>$r]:$r)];
        };
        foreach (['Running'=>['stop','reboot'],'Stopped'=>['start'],'Starting'=>[],'Stopping'=>[],'Rebooting'=>[],'SHUTDOWN'=>[],'unknown'=>[]] as $value=>$allowed) {
            $status=$value;
            refundOk(Cloud::instanceState($value)['allowed_actions']===$allowed,'State allowed actions '.$value);
            foreach (['start','stop','reboot'] as $op) {
                $before=$writes;
                if (in_array($op,$allowed,true)) {$cloud->instanceAction($account,'region','test',$op);refundOk($writes===$before+1,'Valid state operation');}
                else {refundRefuses(fn()=>$cloud->instanceAction($account,'region','test',$op),'Invalid state accepted');refundOk($writes===$before,'Rejected state must not mutate');}
            }
        }
        $status='Running';$wrongId=true;
        refundRefuses(fn()=>$cloud->instanceAction($account,'region','test','stop'),'Mismatched resource accepted');$wrongId=false;
        if ($provider==='ucloud') {refundRefuses(fn()=>$refunds->quote($account,'region','test'),'Unsupported provider');continue;}
        $paid=false;refundRefuses(fn()=>$refunds->quote($account,'region','test'),'Pay as you go refund accepted');$paid=true;
        $status='SHUTDOWN';refundRefuses(fn()=>$refunds->quote($account,'region','test'),'Recycle-bin destruction accepted');$status='Running';
        $amount=0;refundRefuses(fn()=>$refunds->quote($account,'region','test'),'Zero/unknown refund accepted');$amount=12.34;
        if ($provider==='aliyun') {$currency='';refundRefuses(fn()=>$refunds->quote($account,'region','test'),'Missing currency accepted');$currency='USD';}
        $q=$refunds->quote($account,'region','test');refundOk($q['amount']===12.34 && $q['currency']==='USD','Real quote mapping');
        refundRefuses(fn()=>$refunds->submit($account,'other-region','test',$q['token']),'Ticket region binding');
        $amount=13.0;$before=$writes;refundRefuses(fn()=>$refunds->submit($account,'region','test',$q['token']),'Changed quote accepted');refundOk($before===$writes,'Changed quote mutated');$amount=12.34;
        $q=$refunds->quote($account,'region','test');$other=$refunds->quote($account,'region','test');
        $r=$refunds->submit($account,'region','test',$q['token']);refundOk($r['submitted'] && $r['request_id']==='mock-request','Refund confirmed');
        $before=$writes;
        refundRefuses(fn()=>$refunds->submit($account,'region','test',$q['token']),'Ticket replay');
        refundRefuses(fn()=>$refunds->submit($account,'region','test',$other['token']),'Second ticket replay');
        refundRefuses(fn()=>$refunds->quote($account,'region','test'),'New quote after submission');
        refundOk($before===$writes,'Replay mutation');
        // Isolated account binds another operation; timeout remains guarded across all tokens.
        $account['id']++;
        $q=$refunds->quote($account,'region','test');$timeout=true;
        refundRefuses(fn()=>$refunds->submit($account,'region','test',$q['token']),'Timeout should not succeed');$before=$writes;
        refundRefuses(fn()=>$refunds->quote($account,'region','test'),'Timeout allowed retry');refundOk($before===$writes,'Timeout retried mutation');$account['id']++;
    }
    echo "PASS: Chinese states, authoritative action gating, refund quotes, resource binding, reprice, single submission, timeout guards, provider mappings\n";
} finally {
    Http::$transport=null;
    foreach (glob($dir.'/*') ?: [] as $file) if(is_file($file)) unlink($file);
    rmdir($dir);
}
