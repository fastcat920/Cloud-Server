<?php

declare(strict_types=1);
foreach (['Store','Security','Cloud','Objects','Configs','Plans','Checks','Releases','Gtm','Importer','Api'] as $file) {
    require __DIR__.'/../_core/'.$file.'.php';
}
use CloudDesk\{Store,Security,Cloud,Http,Objects,Configs,Importer};

function verify(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}
$directory = sys_get_temp_dir().'/cloud-desk-unit-'.bin2hex(random_bytes(8));
$store = new Store($directory);
$security = new Security($store);
try {
    $store->transaction(function (array &$s) {
        $s['accounts'][] = ['id' => Store::id($s, 'accounts'),'name' => 'one'];
    });
    try {
        $store->transaction(function (array &$s) {
            $s['accounts'][] = ['id' => Store::id($s, 'accounts')];
            throw new RuntimeException('abort');
        });
    } catch (RuntimeException $expected) {
    }
    verify(count($store->read()['accounts']) === 1, 'Rollback failed');
    if (function_exists('pcntl_fork')) {
        $children = [];
        for ($n = 0;$n < 4;$n++) {
            $pid = pcntl_fork();
            if ($pid === 0) {
                for ($i = 0;$i < 20;$i++) {
                    $store->transaction(function (array &$s) {
                        Store::event($s, 'test', 'concurrent');
                    });
                }exit(0);
            }
            $children[] = $pid;
        }
        foreach ($children as $pid) {
            pcntl_waitpid($pid, $status);
            verify(pcntl_wexitstatus($status) === 0, 'Child failed');
        }verify(count($store->read()['events']) === 80, 'Concurrent writes lost data');
    }
    $cipher = $security->encrypt('private-value');
    verify(!str_contains($cipher, 'private-value') && $security->decrypt($cipher) === 'private-value', 'Encryption round trip');
    try {
        $security->decrypt(substr($cipher, 0, -4).'AAAA');
        throw new LogicException('Tampering accepted');
    } catch (RuntimeException $expected) {
    }
    $account = ['id' => 1,'name' => 'test','provider' => 'aliyun','enabled' => true,'site' => 'china','credentials' => ['key' => $security->encrypt('test-id'),'secret' => $security->encrypt('test-secret'),'token' => $security->encrypt('temporary')]];
    $originalZone = date_default_timezone_get();
    foreach (['Asia/Shanghai','UTC','America/Los_Angeles'] as $zone) {
        date_default_timezone_set($zone);
        foreach (['2026-12-07T18:03:06Z'=>['2026-12','2026-11'],'2026-03-31T12:00:00Z'=>['2026-03','2026-02'],'2027-01-01T00:00:00Z'=>['2027-01','2026-12']] as $date=>$expected) {
            verify(Cloud::billingPeriods(strtotime($date))===$expected,'Billing periods must not skip months in '.$zone);
        }
    }
    date_default_timezone_set($originalZone);
    $cloud = new Cloud($security);
    $objects = new Objects($cloud);
    $requests = [];
    Http::$transport = fn () => ['status'=>200,'body'=>json_encode(['Response'=>['InstanceTypeQuotaSet'=>[
        ['InstanceType'=>'S3.SMALL1','Cpu'=>1,'Memory'=>1,'InstanceFamily'=>'S3'],
        ['InstanceType'=>'S3.SMALL1','Cpu'=>1,'Memory'=>1,'InstanceFamily'=>'S3'],
    ]]])];
    $tencent = $account;
    $tencent['provider'] = 'tencent';
    $types = $cloud->serverOptions($tencent,'ap-chongqing','types','ap-chongqing-1');
    verify(count($types)===1 && $types[0]['cpu']===1 && str_contains($types[0]['label'],'1 核 / 1 GB'), 'Tencent Cpu field and unique type labels');
    Http::$transport = function ($method, $url, $headers, $body) use (&$requests) {
        $requests[] = compact('method', 'url', 'headers', 'body');
        if (str_contains($url, 'ecs.aliyuncs.com')) {
            return ['status' => 200,'body' => json_encode(['TotalCount' => 1,'Instances' => ['Instance' => [['InstanceId' => 'i-test','InstanceName' => 'Test','Status' => 'Running','Cpu' => 2,'Memory' => 4096]]]])];
        }
        if (str_contains($url, 'tencentcloudapi.com')) {
            return ['status' => 200,'body' => json_encode(['Response' => ['TotalCount' => 1,'InstanceSet' => [['InstanceId' => 'ins-test','InstanceState' => 'RUNNING','CPU' => 2,'Memory' => 4]]]])];
        }
        if (str_contains($url, 'api.ucloud')) {
            return ['status' => 200,'body' => json_encode(['RetCode' => 0,'TotalCount' => 1,'UHostSet' => [['UHostId' => 'uhost-test','State' => 'Running','CPU' => 2,'Memory' => 4096]]])];
        }
        return ['status' => 200,'body' => '<ListBucketResult><CommonPrefixes><Prefix>目录/</Prefix></CommonPrefixes><Contents><Key>a.txt</Key><Size>5</Size></Contents><NextMarker>a.txt</NextMarker></ListBucketResult>'];
    };
    $computeTransport = Http::$transport;
    Http::$transport = function ($method,$url,$headers,$body) use (&$requests) {
        $requests[] = compact('method','url','headers','body');
        return ['status'=>200,'body'=>json_encode(str_contains($url,'tencentcloudapi.com') ? ['Response'=>['SecurityGroup'=>['SecurityGroupId'=>'sg-created']]] : ['SecurityGroupId'=>'sg-created'])];
    };
    foreach (['aliyun','tencent'] as $provider) {
        $account['provider']=$provider;
        $created=$cloud->createSecurityGroup($account,'test-region','new-group','test description','vpc-test','create-token');
        verify($created['id']==='sg-created','Created security group ID');
        $request=$requests[array_key_last($requests)];
        if ($provider==='aliyun') {
            parse_str($request['body'],$sent);
            verify($sent['VpcId']==='vpc-test' && $sent['Action']==='CreateSecurityGroup' && $request['method']==='POST','Aliyun security group creation');
        } else {
            $sent=json_decode($request['body'],true);
            verify($request['headers']['X-TC-Action']==='CreateSecurityGroup' && str_contains($request['url'],'vpc.') && $sent===['GroupName'=>'new-group','GroupDescription'=>'test description'],'Tencent security group creation whitelist');
        }
    }
    $account['provider']='aliyun';
    $before=count($requests);
    try {
        $cloud->createSecurityGroup($account,'test-region','new-group','description','','token');
        throw new RuntimeException('Missing VPC accepted');
    } catch (CloudDesk\ApiError) {}
    verify(count($requests)===$before,'Missing VPC must fail before cloud request');
    $templateRequests=[];
    $policyState=['Version'=>'7','Ingress'=>[['Protocol'=>'TCP','Port'=>'8080','CidrBlock'=>'10.0.0.0/8','Action'=>'ACCEPT']],'Egress'=>[]];
    Http::$transport=function ($method,$url,$headers,$body) use (&$templateRequests,&$policyState) {
        $templateRequests[]=compact('method','url','headers','body');
        if (($headers['X-TC-Action'] ?? '') === 'DescribeSecurityGroupPolicies') return ['status'=>200,'body'=>json_encode(['Response'=>['SecurityGroupPolicySet'=>$policyState]])];
        if (str_contains($url,'tencentcloudapi.com')) {
            $sent=json_decode($body,true)['SecurityGroupPolicySet'];
            verify(!(isset($sent['Ingress']) && isset($sent['Egress'])),'Tencent rejects simultaneous directions');
            verify($sent['Version']===$policyState['Version'],'Must refresh version between directions');
            foreach (['Ingress','Egress'] as $direction) if (isset($sent[$direction])) $policyState[$direction]=array_merge($policyState[$direction],$sent[$direction]);
            $policyState['Version']=(string)((int)$policyState['Version']+1);
        }
        return ['status'=>200,'body'=>json_encode(str_contains($url,'tencentcloudapi.com') ? ['Response'=>['RequestId'=>'test']] : ['Permissions'=>['Permission'=>[]]])];
    };
    $account['provider']='tencent';
    $cloud->applySecurityTemplate($account,'test-region','sg-test','linux,web,linux,windows');
    verify(array_column($policyState['Ingress'],'Port')===['8080','22','80','443','3389'],'Templates merge unique ports and preserve old rules');
    verify(count($templateRequests)===4 && $policyState['Version']==='9','Separate directions with fresh versions');
    verify($policyState['Egress'][0]['Protocol']==='ALL','Template outbound rule');
    $cloud->applySecurityTemplate($account,'test-region','sg-test','linux,web,windows');
    verify($policyState['Version']==='9','Retry must skip existing exact rules');
    $before=count($templateRequests);
    $cloud->applySecurityTemplate($account,'test-region','sg-test','empty');
    verify(count($templateRequests)===$before,'Empty template must not write rules');
    try {
        $cloud->applySecurityTemplate($account,'test-region','sg-test','invalid');
        throw new RuntimeException('Invalid template accepted');
    } catch (CloudDesk\ApiError) {}
    $account['provider']='aliyun';
    $templateRequests=[];
    $cloud->applySecurityTemplate($account,'test-region','sg-test','linux');
    parse_str($templateRequests[1]['body'],$inbound);
    parse_str($templateRequests[2]['body'],$outbound);
    verify($inbound['Action']==='AuthorizeSecurityGroup' && $inbound['PortRange']==='22/22' && $inbound['SourceCidrIp']==='0.0.0.0/0','Aliyun Linux inbound');
    verify($outbound['Action']==='AuthorizeSecurityGroupEgress' && $outbound['DestCidrIp']==='0.0.0.0/0','Aliyun outbound');
    Http::$transport=$computeTransport;
    $renewTransport=Http::$transport;
    foreach (['aliyun','tencent'] as $provider) {
        $account['provider']=$provider;
        $renewEnabled=false;
        Http::$transport=function($method,$url,$headers,$body) use ($provider,&$renewEnabled) {
            if ($provider==='aliyun') {
                parse_str(parse_url($url,PHP_URL_QUERY) ?? '',$query); parse_str($body,$sent); $params=$sent+$query;
                $action=$params['Action'];
                if ($action==='DescribeInstanceAutoRenewAttribute') $data=['InstanceRenewAttributes'=>['InstanceRenewAttribute'=>[['InstanceId'=>'i-renew','RenewalStatus'=>$renewEnabled ? 'AutoRenewal' : 'Normal','Duration'=>3,'PeriodUnit'=>'Month']]]];
                elseif ($action==='ModifyInstanceAutoRenewAttribute') {
                    $renewEnabled=$params['RenewalStatus']==='AutoRenewal';
                    verify(!$renewEnabled || ($params['Duration']==='3' && $params['PeriodUnit']==='Month'),'Preserve Aliyun renewal duration');
                    $data=[];
                } else $data=['Instances'=>['Instance'=>[['InstanceId'=>'i-renew','InstanceChargeType'=>'PrePaid']]]];
            } else {
                $params=json_decode($body,true);$action=$headers['X-TC-Action'];
                if ($action==='ModifyInstancesRenewFlag') {
                    verify($params['InstanceIds']===['i-renew'],'Only selected instance renewal may change');
                    $renewEnabled=$params['RenewFlag']==='NOTIFY_AND_AUTO_RENEW';$data=[];
                } else $data=['InstanceSet'=>[['InstanceId'=>'i-renew','InstanceChargeType'=>'PREPAID','RenewFlag'=>$renewEnabled ? 'NOTIFY_AND_AUTO_RENEW' : 'NOTIFY_AND_MANUAL_RENEW']]];
                $data=['Response'=>$data];
            }
            return ['status'=>200,'body'=>json_encode($data)];
        };
        verify($cloud->instances($account,'test-region',1)['items'][0]['auto_renew']===false,'Actual disabled state '.$provider);
        verify($cloud->setInstanceRenewal($account,'test-region','i-renew',true)['confirmed']===true,'Renewal enabling verified '.$provider);
        verify($cloud->instances($account,'test-region',1)['items'][0]['auto_renew']===true,'Actual enabled state '.$provider);
        verify($cloud->setInstanceRenewal($account,'test-region','i-renew',false)['auto_renew']===false,'Renewal disabling verified '.$provider);
    }
    Http::$transport=$renewTransport;
    $sameTransport=Http::$transport;
    foreach (['aliyun','tencent'] as $provider) {
        $account['provider']=$provider;$sameRequests=[];
        Http::$transport=function($method,$url,$headers,$body) use ($provider,&$sameRequests) {
            $sameRequests[]=compact('method','url','headers','body');
            parse_str(parse_url($url,PHP_URL_QUERY) ?? '',$query);
            if ($provider==='aliyun') { parse_str($body,$posted);$params=$posted+$query;$action=$params['Action']; }
            else { $params=json_decode($body,true);$action=$headers['X-TC-Action']; }
            if ($action==='DescribeInstances') {
                $row=['InstanceId'=>'source-test','InstanceName'=>'Source','InstanceType'=>'type-test','ImageId'=>'img-source','InstanceChargeType'=>$provider==='aliyun' ? 'PrePaid' : 'PREPAID'];
                if ($provider==='aliyun') $row+=['ZoneId'=>'zone-test','VpcAttributes'=>['VpcId'=>'vpc-test','VSwitchId'=>'subnet-test'],'SecurityGroupIds'=>['SecurityGroupId'=>['sg-one','sg-two']],'InternetChargeType'=>'PayByTraffic','InternetMaxBandwidthOut'=>5];
                else $row+=['Placement'=>['Zone'=>'zone-test'],'VirtualPrivateCloud'=>['VpcId'=>'vpc-test','SubnetId'=>'subnet-test'],'SecurityGroupIds'=>['sg-one','sg-two'],'InternetAccessible'=>['InternetMaxBandwidthOut'=>5,'InternetChargeType'=>'TRAFFIC_POSTPAID_BY_HOUR'],'SystemDisk'=>['DiskId'=>'NEVER-COPY','DiskType'=>'CLOUD_SSD','DiskSize'=>60],'DataDisks'=>[['DiskId'=>'NEVER-COPY','DiskType'=>'CLOUD_PREMIUM','DiskSize'=>100]]];
                $data=$provider==='aliyun' ? ['Instances'=>['Instance'=>[$row]]] : ['InstanceSet'=>[$row]];
            } elseif ($action==='DescribeDisks') $data=['TotalCount'=>2,'Disks'=>['Disk'=>[['Type'=>'system','Size'=>60,'Category'=>'cloud_essd','PerformanceLevel'=>'PL1'],['Type'=>'data','Size'=>100,'Category'=>'cloud_ssd']]]];
            elseif ($action==='DescribeImages') $data=$provider==='aliyun' ? ['Images'=>['Image'=>[['ImageId'=>'img-source','ImageName'=>'Ubuntu']]]] : ['ImageSet'=>[['ImageId'=>'img-source','ImageName'=>'Ubuntu']]];
            else $data=[];
            return ['status'=>200,'body'=>json_encode($provider==='tencent' ? ['Response'=>$data] : $data)];
        };
        $copy=$cloud->instanceBlueprint($account,'test-region','source-test');
        verify($copy['disk']===60 && $copy['data_disks'][0]['size']===100 && $copy['groups']===['sg-one','sg-two'],'Complete source storage and groups '.$provider);
        $options=$copy+['password'=>'New-password-123','token'=>'new-token','months'=>1,'clone'=>$copy];
        foreach ([true,false] as $quote) {
            $cloud->provisionInstance($account,'test-region',$options,$quote);
            $request=$sameRequests[array_key_last($sameRequests)];
            verify(!str_contains($request['body'],'NEVER-COPY'),'Must never reuse source disk IDs');
            if ($provider==='aliyun') {
                parse_str($request['body'],$sent);
                verify($sent['SystemDisk_Category']==='cloud_essd' && $sent['DataDisk_1_Size']==='100' && $sent['SecurityGroupIds_2']==='sg-two','Aliyun same configuration mapping');
            } else {
                $sent=json_decode($request['body'],true);
                verify($sent['SystemDisk']['DiskType']==='CLOUD_SSD' && $sent['DataDisks'][0]['DiskSize']===100 && count($sent['SecurityGroupIds'])===2,'Tencent same configuration mapping');
            }
        }
    }
    $options['clone']['data_disks']=[];
    foreach ([true,false] as $quote) {
        $cloud->provisionInstance($account,'test-region',$options,$quote);
        $sent=json_decode($sameRequests[array_key_last($sameRequests)]['body'],true);
        verify(!array_key_exists('DataDisks',$sent),'Tencent empty data disks must be omitted in quote and create');
        verify($sent['SystemDisk']['DiskType']==='CLOUD_SSD','Keep source system disk without data disks');
    }
    Http::$transport=$sameTransport;
    $renewPayTransport=Http::$transport;
    foreach (['aliyun','tencent'] as $provider) {
        $account['provider']=$provider;$renewPayRequests=[];
        Http::$transport=function($method,$url,$headers,$body) use ($provider,&$renewPayRequests) {
            $renewPayRequests[]=compact('method','url','headers','body');
            parse_str(parse_url($url,PHP_URL_QUERY) ?? '',$q);
            if ($provider==='aliyun') {parse_str($body,$b);$params=$b+$q;$action=$params['Action'];}
            else {$params=json_decode($body,true);$action=$headers['X-TC-Action'];}
            if ($action==='DescribeInstances') {
                $row=['InstanceId'=>'renew-test','InstanceChargeType'=>$provider==='aliyun' ? 'PrePaid' : 'PREPAID','RenewFlag'=>'NOTIFY_AND_AUTO_RENEW','ExpiredTime'=>'2027-01-01T00:00:00Z'];
                $data=$provider==='aliyun' ? ['Instances'=>['Instance'=>[$row]]] : ['InstanceSet'=>[$row]];
            } elseif ($action==='DescribeRenewalPrice') {
                verify($params['PriceUnit']==='Year' && $params['Period']==='1' && $params['ResourceId']==='renew-test','Aliyun annual renewal quote mapping');
                $data=['PriceInfo'=>['Price'=>['TradePrice'=>20,'Currency'=>'USD']]];
            } elseif ($action==='InquiryPriceRenewInstances') {
                verify($params['InstanceChargePrepaid']['Period']===12 && $params['RenewPortableDataDisk']===true,'Tencent renewal quote mapping');
                $data=['Price'=>['InstancePrice'=>['DiscountPrice'=>20,'Currency'=>'USD']]];
            } else {
                if ($provider==='aliyun') verify($params['PeriodUnit']==='Year' && $params['ClientToken']==='renew-token','Aliyun renewal execution token');
                else verify($params['InstanceChargePrepaid']['RenewFlag']==='NOTIFY_AND_AUTO_RENEW' && $params['InstanceIds']===['renew-test'],'Renewal must preserve automatic renewal and selected instance');
                $data=['RequestId'=>'renew-ok'];
            }
            return ['status'=>200,'body'=>json_encode($provider==='aliyun' ? $data : ['Response'=>$data])];
        };
        $quote=$cloud->renewInstance($account,'region-test','renew-test',12,true);
        verify($quote['amount']===20.0 && $quote['currency']==='USD','Normalized renewal quote '.$provider);
        verify($cloud->renewInstance($account,'region-test','renew-test',12,false,'renew-token')['request_id']==='renew-ok','Renewal request '.$provider);
    }
    Http::$transport=$renewPayTransport;
    $computeOptions = ['name'=>'test','zone'=>'zone-test','type'=>'type-test','image'=>'img-test','subnet'=>'subnet-test','vpc'=>'vpc-test','group'=>'sg-test','disk'=>50,'password'=>'Test-password-123','token'=>'test-client-token'];
    foreach (['aliyun','tencent'] as $provider) {
        $account['provider'] = $provider;
        $cloud->provisionInstance($account, 'test-region', $computeOptions);
        $request = $requests[array_key_last($requests)];
        if ($provider === 'aliyun') {
            parse_str($request['body'], $sent);
            if (($sent['Amount'] ?? '') !== '1' || ($sent['InstanceChargeType'] ?? '') !== 'PostPaid' || ($sent['ClientToken'] ?? '') !== 'test-client-token') throw new RuntimeException('Aliyun creation mapping');
        } else {
            $sent = json_decode($request['body'], true);
            if ($sent['InstanceCount'] !== 1 || $sent['VirtualPrivateCloud']['SubnetId'] !== 'subnet-test') throw new RuntimeException('Tencent creation mapping');
            $cloud->reinstallInstance($account,'test-region','ins-test','img-test','Test-password-123');
            $request = $requests[array_key_last($requests)];
            if ($request['headers']['X-TC-Action'] !== 'ResetInstance') throw new RuntimeException('Tencent reinstall mapping');
        }
        $cloud->provisionInstance($account,'test-region',$computeOptions+['charge_type'=>'monthly','months'=>3,'auto_renew'=>true]);
        $renewRequest=$requests[array_key_last($requests)];
        if ($provider==='aliyun') {
            parse_str($renewRequest['body'],$sent);
            verify($sent['AutoRenew']==='true' && $sent['AutoRenewPeriod']==='3','Aliyun creation auto renewal');
        } else {
            $sent=json_decode($renewRequest['body'],true);
            verify($sent['InstanceChargePrepaid']['RenewFlag']==='NOTIFY_AND_AUTO_RENEW','Tencent creation auto renewal');
        }
        $cloud->editSecurityRule($account,'test-region','sg-test',[
            'cidr'=>'10.0.0.0/8','protocol'=>'TCP','policy'=>'allow','direction'=>'in','port'=>'80-90',
            'id'=>$provider==='aliyun'?'sgr-test':'0','version'=>'1','priority'=>'1','description'=>'test',
        ]);
        $request = $requests[array_key_last($requests)];
        if ($provider === 'tencent') {
            $sent=json_decode($request['body'],true);
            if ($request['headers']['X-TC-Action'] !== 'ReplaceSecurityGroupPolicy' || count($sent['SecurityGroupPolicySet']['Ingress']) !== 1 || $sent['SecurityGroupPolicySet']['Ingress'][0]['PolicyIndex'] !== 0) throw new RuntimeException('Single Tencent rule replacement');
        }
        try {
            $cloud->editSecurityRule($account,'test-region','sg-test',['cidr'=>'bad','protocol'=>'TCP','policy'=>'allow','direction'=>'in','port'=>'80']);
            throw new RuntimeException('Invalid CIDR accepted');
        } catch (CloudDesk\ApiError) {}
    }
    foreach (['aliyun','tencent','ucloud'] as $provider) {
        $account['provider'] = $provider;
        $result = $cloud->instances($account, 'test-region', 2, 'org-test');
        verify($result['items'][0]['memory'] === 4 || $result['items'][0]['memory'] === 4.0, 'Instance normalization');
        $cloud->instanceAction($account, 'test-region', $result['items'][0]['id'], 'start');
        $list = $objects->list($account, 'test-region', 'test-bucket');
        verify($list['next'] === 'a.txt' && $list['items'][0]['directory'], 'Object XML parsing');
        $objects->request($account, 'PUT', 'test-region', 'test-bucket', '目录/a.txt', body:'payload');
        $last = end($requests);
        verify($last['body'] === 'payload' && !str_contains($last['url'], 'test-secret'), 'Object upload');
        verify(str_contains($last['headers']['Authorization'], match($provider) {
            'aliyun' => 'OSS4-HMAC-SHA256','tencent' => 'q-sign-algorithm=sha1',default => 'AWS4-HMAC-SHA256'
        }), 'Provider signature');
    }
    Http::$transport = function ($method, $url, $headers, $body) {
        parse_str(parse_url($url, PHP_URL_QUERY) ?? '', $query);
        $action = $query['Action'] ?? $headers['X-TC-Action'] ?? '';
        if ($action === 'QueryAccountBalance') {
            $data = ['Data' => ['AvailableAmount' => '1,234.50','Currency' => 'CNY']];
        } elseif ($action === 'QueryBillOverview') {
            $data = ['Data' => ['Items' => ['Item' => [['PretaxAmount' => '12.30']]]]];
        } elseif ($action === 'DescribeAccountBalance') {
            $data = ['Response' => ['RealBalance' => 123450]];
        } elseif ($action === 'DescribeBillSummaryByProduct') {
             $params=json_decode($body,true);
            verify(isset($params['BeginTime'],$params['EndTime']) && $params['BeginTime']===$params['EndTime'] && !isset($params['Month']), 'Tencent monthly billing range');
            $international=str_contains($url,'billing.intl.');
            $data = ['Response' => ['Ready'=>1,'SummaryTotal'=>[$international ? 'RealTotalCost' : 'realTotalCost'=>'12.30']]];
        } elseif ($action === 'GetBalance') {
            $data = ['RetCode' => 0,'AccountInfo' => ['AmountAvailable' => 1234.5]];
        } else {
            $data = ['RetCode' => 0,'TotalPaidAmount' => 10,'TotalUnpaidAmount' => 2.3];
        }
        return ['status' => 200,'body' => json_encode($data)];
    };
    foreach (['aliyun','tencent','ucloud'] as $provider) {
        $account['provider'] = $provider;
        $billing = $cloud->billing($account);
        verify(abs($billing['balance'] - 1234.5) < 0.001 && abs($billing['current'] - 12.3) < 0.001, 'Billing units and summary fields '.$provider);
    }
    $account['provider']='tencent';
    $account['site']='international';
    verify(abs($cloud->billing($account)['current']-12.3)<0.001,'Tencent international summary');
    Http::$transport=function($method,$url,$headers,$body) {
        if ($headers['X-TC-Action']==='DescribeAccountBalance') return ['status'=>200,'body'=>json_encode(['Response'=>['RealBalance'=>30888]])];
        if ($headers['X-TC-Action']==='DescribeBillSummaryByProduct') return ['status'=>200,'body'=>json_encode(['Response'=>['Ready'=>1,'SummaryTotal'=>['RealTotalCost'=>'0'],'SummaryOverview'=>[]]])];
        verify($url==='https://intlpartnersmgt.intl.tencentcloudapi.com/' && $headers['X-TC-Version']==='2022-09-28','Partner billing endpoint and API version');
        verify(str_contains($headers['Authorization'],'/intlpartnersmgt/tc3_request'),'Partner billing signing service');
        $params=json_decode($body,true);
        verify($params['GroupType']==='product' && isset($params['Month']),'Partner customer summary parameters');
        return ['status'=>200,'body'=>json_encode(['Response'=>['RequestId'=>'partner-test','SummaryDetail'=>[['TotalCost'=>'18.70','Business'=>[['TotalCost'=>'999']]],['TotalCost'=>'1.30']]]])];
    };
    $partnerTransport=Http::$transport;
    $partnerAttempts=0;
    Http::$transport=function($method,$url,$headers,$body) use ($partnerTransport,&$partnerAttempts) {
        if ($headers['X-TC-Action']==='DescribeBillSummary' && ++$partnerAttempts===2) {
            return ['status'=>200,'body'=>json_encode(['Response'=>['Error'=>['Code'=>'RequestLimitExceeded','Message'=>'frequency limit 1']]])];
        }
        return $partnerTransport($method,$url,$headers,$body);
    };
    $bill=$cloud->billing($account);
    verify(abs($bill['current']-20)<0.001 && abs($bill['previous']-20)<0.001,'Partner total sums product rows without double counting nested business');
    verify($bill['query_details'][0]['endpoint']==='intlpartnersmgt.intl.tencentcloudapi.com','Diagnostics reflect actual partner source');
    verify($partnerAttempts===3,'Second month rate limit must retry and recover');
    Http::$transport=function($method,$url,$headers,$body) use ($partnerTransport) {
        if ($headers['X-TC-Action']==='DescribeBillSummary') return ['status'=>200,'body'=>json_encode(['Response'=>['Error'=>['Code'=>'RequestLimitExceeded','Message'=>'frequency limit 1']]])];
        return $partnerTransport($method,$url,$headers,$body);
    };
    try {
        $cloud->billing($account);
        throw new LogicException('Rate limited bill silently saved as zero');
    } catch (RuntimeException $error) {
        verify(str_contains($error->getMessage(),'未保存本次零金额'),'Rate limit exhaustion must fail explicitly');
    }

    Http::$transport=fn()=>['status'=>200,'body'=>json_encode(['Response'=>['Ready'=>1,'SummaryDetail'=>[]]])];
    try {
        $cloud->billing($account);
        throw new LogicException('Missing monthly total silently treated as zero');
    } catch (RuntimeException $error) {
        verify(str_contains($error->getMessage(),'账单总金额'),'Missing total must be an explicit error');
    }
    $account['provider'] = 'cloudflare';
    Http::$transport = fn () => ['status' => 200,'body' => '{"success":false,"errors":[{"message":"Permission denied"}]}'];
    try {
        $cloud->cloudflare($account, 'GET', '/zones');
        throw new LogicException('Cloudflare error ignored');
    } catch (RuntimeException $expected) {
        verify($expected->getMessage() === 'Permission denied', 'Cloudflare error normalization');
    }
    $configs = new Configs($security);
    $version = ['mode' => 'plain','content' => ['z' => 1,'a' => 2]];
    $plain = $configs->encode($version, []);
    verify(strpos($plain, '"z"') < strpos($plain, '"a"'), 'Config preserves original field order');
    $ordered = $configs->encode($version + ['field_order' => ['[]' => ['a','z']]], []);
    verify(strpos($ordered, '"a"') < strpos($ordered, '"z"'), 'Explicit revision field order');
    $nested = $configs->encode(['mode' => 'plain','content' => ['group' => ['a' => 1,'b' => 2], 'rows' => [['x' => 1,'y' => 2]]], 'field_order' => ['["group"]' => ['b','a'], '["rows","0"]' => ['y','x']]], []);
    verify(strpos($nested, '"b"') < strpos($nested, '"a"') && strpos($nested, '"y"') < strpos($nested, '"x"'), 'Nested object and array-item field order');
    verify(strpos(Configs::canonical($version['content']), '"a"') < strpos(Configs::canonical($version['content']), '"z"'), 'Canonical helper remains deterministic');
    $version['mode'] = 'xor_base64';
    $settings = ['xor_key' => $security->encrypt('key')];
    $payload = $configs->encode($version, $settings);
    $raw = base64_decode($payload);
    $decoded = '';
    for ($i = 0;$i < strlen($raw);$i++) {
        $decoded .= $raw[$i] ^ 'key'[$i % 3];
    }verify($decoded === $plain, 'Legacy XOR compatibility');
    if (function_exists('sodium_crypto_sign_keypair')) {
        $pair = sodium_crypto_sign_keypair();
        $settings['signing_secret'] = $security->encrypt(base64_encode(sodium_crypto_sign_secretkey($pair)));
        $version['mode'] = 'signed_xor_v2';
        $encoded = json_decode($configs->encode($version, $settings), true);
        verify($encoded['_format'] === 'fastcat-config-v2' && sodium_crypto_sign_verify_detached(base64_decode($encoded['signature']), $encoded['payload'], sodium_crypto_sign_publickey($pair)), 'Signed config compatibility');
    }
    \CloudDesk\Plans::checkSchema(['type' => 'object','properties' => ['enabled' => ['type' => 'boolean','enum' => [true,false]]]]);
    \CloudDesk\Plans::validate(['enabled' => true,'unknown' => 'preserved'], ['type' => 'object','properties' => ['enabled' => ['type' => 'boolean']],'additionalProperties' => true]);
    try {
        \CloudDesk\Plans::validate('中', ['type' => 'string','minLength' => 2]);
        throw new LogicException('Unicode length accepted');
    } catch (RuntimeException $expected) {
    }
    verify(Configs::canonical(Configs::materialize(['options' => []], ['type' => 'object','properties' => ['options' => ['type' => 'object','properties' => []]]])) === "{\n    \"options\": {}\n}", 'Empty object retains schema type');
    verify(\CloudDesk\Plans::diff(['old' => 1], ['new' => 2])[0]['kind'] === '删除', 'Structural diff');
    // Test importing Laravel's encrypted strings without loading Laravel.
    $legacyKey = random_bytes(32);
    $legacyEncrypt = function ($value) use ($legacyKey) {
        $iv = random_bytes(16);
        $value = openssl_encrypt($value, 'aes-256-cbc', $legacyKey, 0, $iv);
        $iv = base64_encode($iv);
        return base64_encode(json_encode(['iv' => $iv,'value' => $value,'mac' => hash_hmac('sha256', $iv.$value, $legacyKey),'tag' => '']));
    };
    $old = ['v2_cloud_account' => ['rows' => [['id' => 1,'name' => 'Old','provider' => 'aliyun','enabled' => true,'access_key_id_encrypted' => $legacyEncrypt('old-id'),'access_key_secret_encrypted' => $legacyEncrypt('old-secret')]]],'v2_client_config' => ['rows' => [['id' => 5,'config_version' => 7,'content_json' => '{"domains":[]}','encryption_mode' => 'plain','status' => 'draft']]],'v2_client_storage_target' => ['rows' => [['id' => 1,'cloud_account_id' => 1,'provider' => 'aliyun_oss','name' => 'old target','bucket' => 'old-bucket','object_key' => 'config.json','endpoint' => 'oss-cn-hangzhou.aliyuncs.com']]]];
    $store->transaction(function (array &$s) {
        $s['accounts'] = [];
    });
    $result = (new Importer($security))->run($store, $old, 'base64:'.base64_encode($legacyKey));
    verify($result['accounts'] === 1 && $result['targets'] === 1, 'Import counts');
    $imported = $store->read();
    verify($security->decrypt($imported['accounts'][0]['credentials']['secret']) === 'old-secret', 'Import re-encryption');
    verify($imported['versions'][0]['version'] === 7, 'Import preserves versions');
    $path = $directory.'/state.php';
    file_put_contents($path, Store::GUARD.'{broken');
    try {
        $store->transaction(fn (array &$s) => $s['x'] = 1);
        throw new LogicException('Corrupt data accepted');
    } catch (JsonException $expected) {
    }verify(file_get_contents($path) === Store::GUARD.'{broken', 'Corrupt data overwritten');
    verify(Cloud::dnsTtlOptions(['MinTtl'=>600,'AvailableTtls'=>['AvailableTtl'=>['[600,1800,3600]','600','60','bad']]])===[600,1800,3600], 'DNS TTL lists decode JSON entries, deduplicate and honor minimum');
    verify(Cloud::dnsTtlOptions(['MinTtl'=>1,'AvailableTtls'=>['AvailableTtl'=>['1','60','86400','86401']]])===[1,60,86400], 'DNS TTL explicit choices retain cloud order and valid bounds');
    verify(Cloud::dnsTtlOptions(['MinTtl'=>120])===[120,600,1800,3600,43200,86400], 'DNS TTL missing enum uses minimum and valid common durations');
    echo "PASS: atomic store, concurrency, encryption, 3-provider compute/object signing, Cloudflare errors, config compatibility, v1 import, corruption protection\n";
} finally {
    Http::$transport = null;
    foreach (glob($directory.'/*') ?: [] as $file) {
        if (is_file($file)) {
            unlink($file);
        }
    }rmdir($directory);
}
