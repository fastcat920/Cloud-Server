<?php
foreach (['Store','Security','Cloud','Objects'] as $file) require_once __DIR__.'/../_core/'.$file.'.php';
use CloudDesk\{Store,Security,Cloud,Objects,Http};
$d=sys_get_temp_dir().'/bucket-test-'.bin2hex(random_bytes(5));$s=new Store($d);$security=new Security($s);$o=new Objects(new Cloud($security));
$a=['provider'=>'ucloud','enabled'=>true,'credentials'=>['key'=>$security->encrypt('test'),'secret'=>$security->encrypt('test')]];
try {
 Http::$transport=function($method,$url) {
  parse_str(parse_url($url,PHP_URL_QUERY),$p);
  if($p['Action']!=='DescribeBucket' || isset($p['Region']) || $p['Limit']!=='100')throw new RuntimeException('Discovery must not filter by default region');
  return ['status'=>200,'body'=>json_encode(['RetCode'=>0,'DataSet'=>[['BucketName'=>'chengdu-test','Region'=>'cn-chengdu','CreateTime'=>1700000000],['BucketName'=>'beijing-test','Region'=>'cn-bj','CreateTime'=>1700000000]]])];
 };
 $r=$o->buckets($a,'cn-hangzhou');
 if(array_column($r['items'],'region')!==['cn-chengdu','cn-bj'])throw new RuntimeException('Actual regions lost');
 Http::$transport=function($method,$url) {
  if(str_contains($url,'api.ucloud'))return ['status'=>200,'body'=>json_encode(['RetCode'=>171,'Message'=>'Signature VerifyAC Error'])];
  if(!str_contains($url,'s3-cn-bj.ufileos.com'))throw new RuntimeException('Wrong S3 region');
  return ['status'=>200,'body'=>'<ListAllMyBucketsResult><Buckets><Bucket><Name>s3-test</Name></Bucket></Buckets></ListAllMyBucketsResult>'];
 };
 $fallback=$o->buckets($a,'cn-bj');
 if($fallback['items'][0]['name']!=='s3-test' || empty($fallback['warning']))throw new RuntimeException('S3 fallback must remain usable with explicit incomplete-scope warning');
 echo "PASS: UCloud discovery ignores default region and preserves actual bucket regions\n";
}finally{Http::$transport=null;foreach(glob($d.'/*')?:[] as $f)if(is_file($f))unlink($f);rmdir($d);}
