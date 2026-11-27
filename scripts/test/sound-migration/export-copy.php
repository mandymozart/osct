<?php
// Materialize the existing editable archive projection into a caller-created test directory, without downloading media.
spl_autoload_register(static function($class) { require __DIR__.'/../../../server/api/src/'.$class.'.php'; });
$input=json_decode(file_get_contents($argv[1]),false,512,JSON_THROW_ON_ERROR);
$config=$input->configuration;
$data=['configuration'=>$config,'files'=>[],'credits'=>[],'plugins'=>$input->sources ?? []];
foreach ($input->files ?? [] as $url=>$info) $data['files'][]=(array)$info+['url'=>$url];
$plan=ExportArchive::plan($data);
$record=['experience'=>$config->experience->id,'build'=>$input->build ?? null,'files'=>[]];
foreach ($plan['downloads'] as $path=>$item) $record['files'][]=['path'=>$path,'url'=>$item['url']];
$plan['texts']['export.json']=json_encode($record,JSON_THROW_ON_ERROR);
foreach ($plan['texts'] as $file=>$bytes) {
    if (str_contains($file,'..') || str_starts_with($file,'/') || str_contains($file,'\\')) throw new RuntimeException('Unexpected archive path');
    $dest=$argv[2].'/'.$file;
    if (!is_dir(dirname($dest))) mkdir(dirname($dest),0777,true);
    file_put_contents($dest,$bytes);
}
