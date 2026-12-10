<?php
// Loaded only by the explicitly enabled cli-server test router.
function networkFixture(string $host, array $params, array $headers): array
{
    $ali=str_contains($host,'aliyuncs.com');
    $action=$ali ? ($params['Action'] ?? '') : ($headers['X-TC-Action'] ?? '');
    $path=getenv('CLOUD_DESK_DATA').'/mock-network-inventory.php';
    $state=is_file($path) ? json_decode(substr(file_get_contents($path),strlen(CloudDesk\Store::GUARD)),true) : [
        'vpcs'=>[['VpcId'=>'vpc-test','VpcName'=>'Test VPC','CidrBlock'=>'10.0.0.0/16','Status'=>'Available']],
        'subnets'=>[['VpcId'=>'vpc-test','VSwitchId'=>'vsw-test','SubnetId'=>'vsw-test','VSwitchName'=>'Test subnet','SubnetName'=>'Test subnet','ZoneId'=>'zone-b','Zone'=>'zone-b','CidrBlock'=>'10.0.0.0/24','Status'=>'Available','AvailableIpAddressCount'=>200]],
        'groups'=>[['SecurityGroupId'=>'sg-test','SecurityGroupName'=>'Test group','VpcId'=>'vpc-test']],
    ];
    $data=['RequestId'=>'network-test-request'];
    if ($action==='DescribeVpcs') $data+=['TotalCount'=>count($state['vpcs']),...($ali ? ['Vpcs'=>['Vpc'=>$state['vpcs']]] : ['VpcSet'=>$state['vpcs']])];
    elseif (in_array($action,['DescribeVSwitches','DescribeSubnets'],true)) $data+=['TotalCount'=>count($state['subnets']),...($ali ? ['VSwitches'=>['VSwitch'=>$state['subnets']]] : ['SubnetSet'=>$state['subnets']])];
    elseif ($action==='DescribeZones') $data+=$ali ? ['Zones'=>['Zone'=>[['ZoneId'=>'zone-a','LocalName'=>'Empty zone'],['ZoneId'=>'zone-b','LocalName'=>'Ready zone']]]] : ['ZoneSet'=>[['Zone'=>'zone-a','ZoneName'=>'Empty zone'],['Zone'=>'zone-b','ZoneName'=>'Ready zone']]];
    elseif ($action==='DescribeInstanceTypes') $data+=['InstanceTypes'=>['InstanceType'=>[['InstanceTypeId'=>'type-test','CpuCoreCount'=>2,'MemorySize'=>2]]]];
    elseif ($action==='DescribeImages') $data+=['Images'=>['Image'=>[['ImageId'=>'img-test','ImageName'=>'Ubuntu']]]];
    elseif ($action==='DescribeSecurityGroups') $data+=['TotalCount'=>count($state['groups']),...($ali ? ['SecurityGroups'=>['SecurityGroup'=>$state['groups']]] : ['SecurityGroupSet'=>$state['groups']])];
    elseif ($action==='CreateSecurityGroup') {
        $id='sg-new-'.count($state['groups']);$state['groups'][]=['SecurityGroupId'=>$id,'SecurityGroupName'=>$params['SecurityGroupName'],'VpcId'=>$params['VpcId']];
        $data+=['SecurityGroupId'=>$id];
    }
    elseif ($action==='CreateVpc') {
        $id='vpc-new-'.count($state['vpcs']);$state['vpcs'][]=['VpcId'=>$id,'VpcName'=>$params['VpcName'],'CidrBlock'=>$params['CidrBlock'],'Status'=>'Available'];
        $data+=$ali ? ['VpcId'=>$id] : ['Vpc'=>['VpcId'=>$id]];
    } elseif (in_array($action,['CreateVSwitch','CreateSubnet'],true)) {
        $id='subnet-new-'.count($state['subnets']);$zone=$params[$ali ? 'ZoneId' : 'Zone'];$name=$params[$ali ? 'VSwitchName' : 'SubnetName'];
        $state['subnets'][]=['VpcId'=>$params['VpcId'],'VSwitchId'=>$id,'SubnetId'=>$id,'VSwitchName'=>$name,'SubnetName'=>$name,'ZoneId'=>$zone,'Zone'=>$zone,'CidrBlock'=>$params['CidrBlock'],'Status'=>'Available','AvailableIpAddressCount'=>200];
        $data+=$ali ? ['VSwitchId'=>$id] : ['Subnet'=>['SubnetId'=>$id]];
    }
    file_put_contents($path,CloudDesk\Store::GUARD.json_encode($state));
    return ['status'=>200,'body'=>json_encode($ali ? $data : ['Response'=>$data])];
}
