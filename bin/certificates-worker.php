<?php

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
foreach (['Store','Security','Cloud','Notifications','Certificates','Api'] as $file) {
    require_once dirname(__DIR__).'/_core/'.$file.'.php';
}
try {
    $directory = getenv('CLOUD_DESK_DATA') ?: dirname(__DIR__).'/_core/data';
    if (!is_dir($directory)) throw new RuntimeException('请先初始化工作台');
    if (function_exists('posix_geteuid') && fileowner($directory) !== posix_geteuid()) {
        throw new RuntimeException('请以数据目录所有者运行证书巡检');
    }
    $store = new CloudDesk\Store($directory);
    $notifications = new CloudDesk\Notifications($store, new CloudDesk\Security($store));
    $ssl = new CloudDesk\Certificates($store, $notifications);
    echo 'Checked: '.$ssl->run().PHP_EOL;
    echo 'Processed notifications: '.$notifications->process(10).PHP_EOL;
} catch (Throwable $error) {
    fwrite(STDERR, 'SSL worker failed: '.$error->getMessage().PHP_EOL);
    exit(1);
}
