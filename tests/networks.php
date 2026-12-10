<?php

declare(strict_types=1);
foreach (['Store','Security','Cloud','Api'] as $file) require_once __DIR__.'/../_core/'.$file.'.php';
use CloudDesk\{Store,Security,Cloud,Http,Networks,ApiError};
function ok(bool $value, string $message): void { if (!$value) throw new RuntimeException($message); }
function refuses(callable $fn, string $message): void { try {$fn();} catch (RuntimeException $error) {return;} throw new RuntimeException($message); }
$directory=sys_get_temp_dir().'/cloud-networks-'.bin2hex(random_bytes(6));
$store=new Store($directory);$security=new Security($store);$cloud=new Cloud($security);
$account=['id'=>1,'name'=>'test','provider'=>'tencent','enabled'=>true,'credentials'=>['key'=>$security->encrypt('test-key'),'secret'=>$security->encrypt('test-secret')]];
try {
    ok(Networks::contains('10.0.0.0/16','10.0.3.0/24'),'CIDR containment');
    ok(!Networks::contains('10.0.0.0/24','10.0.1.0/24'),'CIDR outside');
    ok(Networks::overlaps('10.0.0.0/23','10.0.1.0/24'),'CIDR overlap');
    ok(!Networks::overlaps('10.0.0.0/24','10.0.1.0/24'),'CIDR adjacent');
    refuses(fn()=>Networks::cidr('10.0.0.1/24'),'Host bits accepted');
    refuses(fn()=>Networks::cidr('10.0.0.0/33'),'Invalid prefix accepted');
    refuses(fn()=>Networks::cidr('::/0'),'IPv6 accepted');
    foreach (['aliyun','tencent'] as $provider) {
        $account['provider']=$provider;
        $vpcs=[];$subnets=[];$vpcWrites=0;$subnetWrites=0;$failSubnet=true;$timeoutVpc=false;$timeoutSubnet=false;$dropVpc=false;
        Http::$transport=function($method,$url,$headers,$body) use ($provider,&$vpcs,&$subnets,&$vpcWrites,&$subnetWrites,&$failSubnet,&$timeoutVpc,&$timeoutSubnet,&$dropVpc) {
            $ali=$provider==='aliyun';
            if ($ali) {parse_str(parse_url($url,PHP_URL_QUERY) ?? '',$params);parse_str($body,$posted);$params=$posted+$params;$action=$params['Action'];}
            else {$params=json_decode($body,true);$action=$headers['X-TC-Action'];}
            $data=[];
            if ($action==='DescribeVpcs') $data=$ali ? ['TotalCount'=>count($vpcs),'Vpcs'=>['Vpc'=>array_values($vpcs)]] : ['TotalCount'=>count($vpcs),'VpcSet'=>array_values($vpcs)];
            elseif (in_array($action,['DescribeVSwitches','DescribeSubnets'],true)) $data=$ali ? ['TotalCount'=>count($subnets),'VSwitches'=>['VSwitch'=>array_values($subnets)]] : ['TotalCount'=>count($subnets),'SubnetSet'=>array_values($subnets)];
            elseif ($action==='DescribeZones') $data=$ali ? ['Zones'=>['Zone'=>[['ZoneId'=>'zone-a','LocalName'=>'A'],['ZoneId'=>'zone-b','LocalName'=>'B']]]] : ['ZoneSet'=>[['Zone'=>'zone-a','ZoneName'=>'A'],['Zone'=>'zone-b','ZoneName'=>'B']]];
            elseif ($action==='DescribeSecurityGroups') $data=$ali ? ['TotalCount'=>1,'SecurityGroups'=>['SecurityGroup'=>[['SecurityGroupId'=>'sg-test','SecurityGroupName'=>'test','VpcId'=>array_key_first($vpcs)]]]] : ['TotalCount'=>0,'SecurityGroupSet'=>[]];
            elseif ($action==='CreateVpc') {
                ok($method==='POST','Vpc mutation must use POST');$vpcWrites++;$id='vpc-'.$vpcWrites;
                if (!$dropVpc) $vpcs[$id]=['VpcId'=>$id,'VpcName'=>$params['VpcName'],'CidrBlock'=>$params['CidrBlock'],'Status'=>$ali ? 'Pending' : 'Available'];
                if ($ali) ok(isset($params['ClientToken']),'Aliyun VPC idempotency');
                else ok(!isset($params['ClientToken']),'No invented Tencent ClientToken');
                if ($timeoutVpc) throw new RuntimeException('云服务请求超时（28）');
                $data=$ali ? ['VpcId'=>$id] : ['Vpc'=>['VpcId'=>$id]];
            } elseif (in_array($action,['CreateVSwitch','CreateSubnet'],true)) {
                $subnetWrites++;
                if ($failSubnet) { $failSubnet=false;throw new RuntimeException('InvalidParameterValue: test recoverable failure'); }
                $id='subnet-'.$subnetWrites;
                $subnets[$id]=['VpcId'=>$params['VpcId'],$ali ? 'VSwitchId' : 'SubnetId'=>$id,$ali ? 'VSwitchName' : 'SubnetName'=>$params[$ali ? 'VSwitchName' : 'SubnetName'],'CidrBlock'=>$params['CidrBlock'],$ali ? 'ZoneId' : 'Zone'=>$params[$ali ? 'ZoneId' : 'Zone'],'Status'=>$ali ? 'Pending' : 'Available','AvailableIpAddressCount'=>200];
                if ($ali) ok(strlen($params['ClientToken'])<=64,'Subnet client token limit');
                else ok(!isset($params['ClientToken']),'No invented subnet token');
                if ($timeoutSubnet) throw new RuntimeException('云服务请求超时（28）');
                $data=$ali ? ['VSwitchId'=>$id] : ['Subnet'=>['SubnetId'=>$id]];
            } else throw new RuntimeException('Unexpected operation '.$action);
            return ['status'=>200,'body'=>json_encode($ali ? $data : ['Response'=>$data])];
        };
        $networks=new Networks($cloud,$store);
        $input=['mode'=>'new','zone'=>'zone-b','vpc_id'=>'','vpc_name'=>'Test','vpc_cidr'=>'10.0.0.0/16','subnet_name'=>'Servers','subnet_cidr'=>'10.0.1.0/24'];
        $token=bin2hex(random_bytes(16));
        $job=$networks->create($account,'region',$input,$token);
        ok($job['phase']==='wait_vpc' && $vpcWrites===1,'Creates only VPC first '.$provider);
        if ($provider==='aliyun') {
            $wait=$networks->create($account,'region',$input,$token);
            ok($wait['phase']==='wait_vpc' && $subnetWrites===0,'Must wait for async VPC');
            $vpcs['vpc-1']['Status']='Available';
        }
        $job=$networks->create($account,'region',$input,$token);
        ok($job['phase']==='create_subnet' && $job['vpc_id']==='vpc-1' && $job['error']!=='','Subnet failure retains VPC');
        $networks=new Networks($cloud,$store); // Resume after a new HTTP request/process.
        $job=$networks->create($account,'region',$input,$token);
        ok($job['phase']==='wait_subnet' && $vpcWrites===1,'Retry never duplicates VPC');
        if ($provider==='aliyun') {
            ok($networks->create($account,'region',$input,$token)['phase']==='wait_subnet','Wait for async subnet');
            foreach ($subnets as &$subnet) $subnet['Status']='Available';unset($subnet);
        }
        $job=$networks->create($account,'region',$input,$token);
        ok($job['phase']==='done' && $vpcWrites===1 && $subnetWrites===2,'Creation finished '.$provider);
        $networks->create($account,'region',$input,$token);
        ok($vpcWrites===1 && $subnetWrites===2,'Repeated success cannot create again');
        refuses(fn()=>$networks->create($account,'region',array_replace($input,['subnet_cidr'=>'10.0.2.0/24']),$token),'Changed job input accepted');
        $selection=['zone'=>'zone-b','subnet'=>$job['subnet_id'],'vpc'=>$job['vpc_id'],'group'=>'sg-test'];
        $networks->validateSelection($account,'region',$selection);
        refuses(fn()=>$networks->validateSelection($account,'region',array_replace($selection,['zone'=>'zone-a'])),'Wrong zone accepted');
        refuses(fn()=>$networks->validateSelection($account,'region',array_replace($selection,['vpc'=>'other'])),'Wrong VPC accepted');
        if ($provider==='aliyun') refuses(fn()=>$networks->validateSelection($account,'region',array_replace($selection,['group'=>'sg-other'])),'Wrong security group accepted');
        $existing=array_replace($input,['mode'=>'existing','vpc_id'=>'vpc-1','vpc_name'=>'','vpc_cidr'=>'']);
        refuses(fn()=>$networks->create($account,'region',$existing,bin2hex(random_bytes(16))),'Overlapping subnet accepted');
        refuses(fn()=>$networks->create($account,'region',array_replace($existing,['subnet_cidr'=>'10.2.0.0/24']),bin2hex(random_bytes(16))),'Subnet outside parent accepted');
        refuses(fn()=>$networks->create($account,'region',array_replace($input,['vpc_cidr'=>'8.0.0.0/8']),bin2hex(random_bytes(16))),'Public network CIDR accepted');
        $timeoutVpc=true;$vpcs=[];$subnets=[];
        $token=bin2hex(random_bytes(16));
        $job=$networks->create($account,'region',$input,$token);$writes=$vpcWrites;
        ok($job['phase']==='uncertain_vpc','Timeout must be ambiguous');
        foreach ($vpcs as &$vpc) $vpc['Status']='Available';unset($vpc);
        $timeoutVpc=false;
        $job=$networks->create($account,'region',$input,$token);
        ok($vpcWrites===$writes && $job['vpc_id']!=='','Reconcile timed-out VPC by unique name');
        foreach ($subnets as &$subnet) $subnet['Status']='Available';unset($subnet);
        $job=$networks->create($account,'region',$input,$token);
        ok($job['phase']==='done','Recovered timeout completes');
        $timeoutVpc=true;$dropVpc=true;$token=bin2hex(random_bytes(16));
        $job=$networks->create($account,'region',$input,$token);$writes=$vpcWrites;
        $networks->create($account,'region',$input,$token);
        $networks->create($account,'region',$input,$token);
        ok($vpcWrites===$writes,'Ambiguous absent resource must never blindly retry');
        $dropVpc=false;$timeoutVpc=false;$timeoutSubnet=true;
        $existing=array_replace($existing,['vpc_id'=>array_key_first($vpcs),'subnet_cidr'=>'10.0.3.0/24']);
        $token=bin2hex(random_bytes(16));$job=$networks->create($account,'region',$existing,$token);$writes=$subnetWrites;
        ok($job['phase']==='uncertain_subnet','Subnet timeout uncertain');
        foreach ($subnets as &$subnet) $subnet['Status']='Available';unset($subnet);
        $job=$networks->create($account,'region',$existing,$token);
        ok($job['phase']==='done' && $subnetWrites===$writes,'Recover subnet timeout without duplicate');
        ok(count($networks->pending($account,'region'))>=1,'Pending operations survive form closure');
    }
    $pages=[];$account['provider']='tencent';
    Http::$transport=function($method,$url,$headers,$body) use (&$pages) {
        $params=json_decode($body,true);$pages[]=$params['Offset'];
        $rows=[];for ($i=(int)$params['Offset'];$i<min(101,(int)$params['Offset']+100);$i++) $rows[]=['VpcId'=>'vpc-'.$i,'VpcName'=>'VPC','CidrBlock'=>'10.0.0.0/16'];
        return ['status'=>200,'body'=>json_encode(['Response'=>['TotalCount'=>101,'VpcSet'=>$rows]])];
    };
    ok(count((new Networks($cloud))->catalog($account,'region','vpcs')['vpcs'])===101 && $pages===['0','100'],'Complete pagination and string offsets');
    $account['provider']='aliyun';$pages=[];
    Http::$transport=function($method,$url,$headers,$body) use (&$pages) {
        parse_str(parse_url($url,PHP_URL_QUERY),$params);
        ok($params['PageSize']==='50','Aliyun network page size must respect API maximum');
        $pages[]=$params['PageNumber'];$rows=[];
        for ($i=((int)$params['PageNumber']-1)*50;$i<min(51,(int)$params['PageNumber']*50);$i++) $rows[]=['VpcId'=>'vpc-'.$i,'VpcName'=>'VPC','CidrBlock'=>'10.0.0.0/16','Status'=>'Available'];
        return ['status'=>200,'body'=>json_encode(['TotalCount'=>51,'Vpcs'=>['Vpc'=>$rows]])];
    };
    ok(count((new Networks($cloud))->catalog($account,'region','vpcs')['vpcs'])===51 && $pages===['1','2'],'Aliyun complete network pagination');
    $account['provider']='tencent';
    Http::$transport=fn()=>['status'=>200,'body'=>json_encode(['Response'=>[]])];
    refuses(fn()=>(new Networks($cloud))->catalog($account,'region'),'Malformed response must not become empty list');
    echo "PASS: network pagination, CIDR validation, async creation, retained VPC, safe retries, timeout reconciliation and final selection checks\n";
} finally {
    Http::$transport=null;
    foreach (glob($directory.'/*') ?: [] as $path) if (is_file($path)) unlink($path);
    rmdir($directory);
}
