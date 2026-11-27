"""Exercise the real HTTP routes against a copy of the migrated shadow; never use application config or credentials."""
import hashlib
import json
import os
from pathlib import Path
import secrets
from urllib.parse import urlsplit
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from contextlib import closing

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
read=lambda p:json.loads(p.read_bytes())
sha=lambda b:hashlib.sha256(b).hexdigest()
def patch(path,old,new):
    text=path.read_text(encoding='utf8')
    assert text.count(old)==1,(path,old)
    path.write_text(text.replace(old,new),encoding='utf8')

def run(s,book,pins,tmp):
    api=tmp/'api';api.mkdir()
    shutil.copytree(ROOT/'server/api/src',api/'src');shutil.copy(ROOT/'server/api/index.php',api)
    shutil.copytree(ROOT/'server/api/db',api/'db',ignore=shutil.ignore_patterns('*.sqlite','content','*.log'))
    shutil.copy(HERE/'CandidateHttp.php',api/'src')
    shutil.copy(ROOT/'server/tools/sound-migration/Plan.php',api/'src')
    # These changes exist exclusively in the temporary server package. All actual route handlers run.
    patch(api/'index.php',"foreach (['Version',","require __DIR__.'/src/CandidateHttp.php'; require __DIR__.'/src/Plan.php';\nforeach (['Version',")
    patch(api/'src/Editor.php',"return (int) explode('.', $schema)","return $schema === 'candidate-387' || (int) explode('.', $schema)")
    patch(api/'src/Experiences.php',"!preg_match('/^\\d+\\.\\d+$/', $version->schema)","($version->schema!=='candidate-387' && !preg_match('/^\\d+\\.\\d+$/', $version->schema))")
    patch(api/'src/Experiences.php',"PublishJob::answer(PublishJob::start", "if ($version['schema']==='candidate-387') CandidateHttp::check($experienceId,$version['configuration'],$injected);\n        PublishJob::answer(PublishJob::start")
    # A repeated import should preserve saved registrations, attribution and edit history.
    patch(api/'src/Experiences.php', 'Plugins::save($experienceId, (string) $pluginId, $files, $user);',
          "if (Plugins::current($experienceId,(string)$pluginId)!==$files) Plugins::save($experienceId, (string) $pluginId, $files, $user);")
    patch(api/'src/Experiences.php',"$body = Editor::body();\n        $create = ($body->create ?? false) === true;",
          "$body = CandidateHttp::historicalImport($experienceId,Editor::body());\n        $create = ($body->create ?? false) === true;")
    patch(api/'src/Reverts.php',"foreach ($rows as $row) {\n            $item =", "foreach ($rows as $row) {\n            $row=CandidateHttp::history($row);\n            $item =")
    db=tmp/'api.sqlite'
    with closing(sqlite3.connect(s/'shadow.sqlite')) as source, closing(sqlite3.connect(db)) as conn:
        source.backup(conn)
        token=secrets.token_urlsafe(32)
        conn.execute("INSERT INTO sessions(id,user_id,token_hash,created_at,last_used_at) VALUES(?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                     ('candidate-proof','38700000-0000-4000-8000-000000000001',sha(token.encode())))
        conn.commit()
    authority=read(s/'reentry-authority.json');history=read(s/'historical-row.json')
    guard=tmp/'history.json';guard.write_text(json.dumps({history['id']:dict(book=book,
      hashes={k:v['rowHash'] for k,v in authority['history'].items()},transient=read(s/'transient-row.json'))}))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    origin=f'http://127.0.0.1:{port}'
    env={k:v for k,v in os.environ.items() if not k.startswith('OSCT_')}
    env.update(OSCT_ENV='local',OSCT_DB_SQLITE_PATH=str(db),OSCT_SECRET=secrets.token_urlsafe(48),
      OSCT_CONTENT_STORE_DIR=str(tmp/'store'),OSCT_LOG_PATH=str(tmp/'log'),CANDIDATE_HISTORY=str(guard),CANDIDATE_IMPORT=str(tmp/'import.json'))
    server=subprocess.Popen(['php','-S',f'127.0.0.1:{port}','-t',str(tmp),str(api/'index.php')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    def call(method,route,body=None,expected=(200,),auth=True):
        headers={'Content-Type':'application/json'}
        if auth:headers['Authorization']='Bearer '+token
        req=urllib.request.Request(origin+'/api/'+route,data=None if body is None else json.dumps(body).encode(),headers=headers,method=method)
        try:r=urllib.request.urlopen(req,timeout=20)
        except urllib.error.HTTPError as err:r=err
        with r:
            data=json.loads(r.read())
            assert r.status in expected,(route,r.status,str(data)[:600]);return data
    def snapshot():
        with closing(sqlite3.connect(db)) as conn:
            return list(conn.iterdump()),{str(p):sha(p.read_bytes()) for p in (tmp/'store').rglob('*') if p.is_file()}
    def verify(id,historical,payload,plugins,expected_scenes,media=None,mirror=None):
        (tmp/'import.json').write_text(json.dumps(dict(historical=historical,normalized=payload)),encoding='utf8')
        route='editor/experiences/'+id
        def ingest(create=False):
            request={**historical,'create':create}
            if not create:
                confirm=call('POST',route+'/import',request,(409,))['error']
                assert confirm['code']=='confirm-import',confirm
                request['confirm']=confirm['confirmation']['id']
            return call('POST',route+'/import',request,(200,201))
        call('POST',route+'/import',historical,(401,),False)
        before=snapshot()
        changed=json.loads(json.dumps(historical));changed['configuration']['experience']['title']='unapproved'
        assert call('POST',route+'/import',changed,(409,))['error']['code']=='historical-evidence'
        for schema in ('6.11','6.12','7.0'):
            future=json.loads(json.dumps(historical));future['configuration']['version']['schema']=schema
            (tmp/'import.json').write_text(json.dumps(dict(historical=future,normalized=payload)),encoding='utf8')
            assert call('POST',route+'/import',future,(409,))['error']['code']=='unsupported-schema'
            assert before==snapshot()
        (tmp/'import.json').write_text(json.dumps(dict(historical=historical,normalized=payload)),encoding='utf8')
        def history_state():
            with closing(sqlite3.connect(db)) as conn:
                return (conn.execute('SELECT * FROM changes WHERE experience_id=? ORDER BY id',(id,)).fetchall(),
                        conn.execute('SELECT * FROM plugins WHERE experience_id=? ORDER BY id',(id,)).fetchall())
        old=history_state()
        first=ingest(id!=book);once=history_state()
        again=ingest()
        assert history_state()==once and old==once, 'Repeat or unchanged-source import rewrote rows'
        assert first['draft']['hash']==again['draft']['hash']
        if id==book:
            result=call('POST',route+'/changes/'+history['id']+'/revert',{'apply':True})
            assert result['applied'],result
            with closing(sqlite3.connect(db)) as conn:
                row=conn.execute('SELECT before_json,after_json FROM changes WHERE id=?',(history['id'],)).fetchone()
                assert row==(history['before_json'],history['after_json'])
                assert conn.execute('SELECT reverts FROM changes WHERE id=?',(result['written'][0],)).fetchone()[0]==history['id']
                fresh=json.loads(conn.execute('SELECT experience_json FROM experiences WHERE id=?',(id,)).fetchone()[0])
                assert fresh['logic']['sound']['modules']['voice']['values']['length']==0.625
            for invalid in [[p for p in plugins if p['id']!='sampler'], [p for p in plugins if p['id']!='project-tone'],[{**p,'code':p['code']+' '} if p['id']=='sampler' else p for p in plugins],
                            [{**p,'registrationRevision':'0'*64} if p['id']=='project-tone' else p for p in plugins]]:
                before=snapshot();error=call('POST',route+'/publish',{'env':'local','plugins':invalid},(409,))['error']
                assert error['code'] in ('stale-sound-registration','candidate-provider','factory-registration','unknown-sound-modules'),error
                assert before==snapshot()
        call('POST',route+'/publish',{'env':'local','plugins':plugins})
        path='content/local/'+id
        latest=call('GET',path+'/latest.json',auth=False);build=latest['build']
        cfg=call('GET',path+'/'+build+'/game.config.json',auth=False)
        assert cfg['version']['schema']=='candidate-387' and len(cfg['scenes'])==expected_scenes
        if mirror:
            assert {p['src'] for p in cfg['plugins']}==set(mirror)
        export=os.environ.get('OSCT_TEST_FROZEN_CASES')
        if export and id=='resolved':
            source=next(p.parent for p in (tmp/'store').rglob('game.config.json') if p.parent.name==build)
            dest=Path(export)/'final'/build
            shutil.copytree(source,dest,dirs_exist_ok=True)
            (dest.parent/'latest.json').write_text(json.dumps(latest),encoding='utf8')
        proof=tmp/'publication.json'
        proof.write_text(json.dumps(dict(origin=origin,book=id,media=media,mirror=mirror,scenes=expected_scenes,plugins=len(cfg.get('plugins',[])))))
        subprocess.run(['node',HERE/'release-reader.mjs',proof],check=True,timeout=70)
        if os.environ.get('OSCT_TEST_FROZEN_CASES') and media:
            raw=pins/(id+'-'+historical['configuration']['version']['hash'][:12])
            spec=read(proof);spec.update(fixture=str(raw/'game.config.json'),schema='6.0',fileManifest=str(raw/'files.json'),fixtureBase=historical['assetsBase'])
            proof.write_text(json.dumps(spec))
            subprocess.run(['node',HERE/'release-reader.mjs',proof],check=True,timeout=70)
            assert sha((raw/'game.config.json').read_bytes())==next(r['configSha256'] for r in read(ROOT/'fixtures/sound-migration/inputs.json')['published'] if r['experience']==id)
            print(id,'immutable schema 6.0 cold reader passed',flush=True)
        print(f'{id}: {build}, {expected_scenes} scenes, {len(cfg.get("plugins",[]))} published plugins, media {media["digest"] if media else os.environ["OSCT_TEST_MEDIA_SHA256"]}',flush=True)
    try:
        for _ in range(80):
            try:
                with socket.create_connection(('127.0.0.1',port),.2):break
            except OSError:time.sleep(.05)
        content=read(s/'http-content.json')
        config=content['configuration']
        plugins=[]
        with closing(sqlite3.connect(db)) as conn:
            for p in content['providers']:
                if not p['soundModules']:continue
                receipt=json.loads(conn.execute('SELECT sound_record_json FROM plugins WHERE experience_id=? AND id=?',(book,p['id'])).fetchone()[0])
                plugins.append(dict(id=p['id'],api='4.4',code=(s/'artifacts'/p['codeHash']).read_bytes().decode('utf8'),
                    registrationRevision=receipt['sourceRevision'],registered=dict(soundModules=p['soundModules'])))
        verify(book,read(s/(book+'.export')),dict(configuration=config,assetsBase=content['assetsBase'],files=content['files'],sources=content['sources']),plugins,len(config['scenes']))
        if book=='resolved':
            for row in read(ROOT/'fixtures/sound-migration/inputs.json')['published']:
                folder=pins/(row['experience']+'-'+row['build'])
                raw=(folder/'game.config.json').read_bytes();assert sha(raw)==row['configSha256']
                cfg=json.loads(raw)
                targets={e['target']['imageSrc'] for e in cfg['entries'] if e.get('target') and e['target'].get('enabled') is not False}
                media=None
                for f in read(folder/'export.json')['files']:
                    if f['url'] not in targets:continue
                    roots=[ROOT/'fixtures/demo'] if row['experience']=='demo' else [pins.parents[2]/'osct-content/content',ROOT/'fixtures/content']
                    for base in roots:
                        asset=base/f['path']
                        if asset.is_file():
                            digest=sha(asset.read_bytes())
                            if digest.startswith(f.get('sha256') or f['v']):
                                media=dict(url=f['url'],path=str(asset),digest=digest);break
                    if media:break
                assert media,'No verified target media in local baseline copy: '+row['experience']
                base='https://buildingfictions.b-cdn.net/osct/staging/'+row['experience']+'/'+row['build']
                mirror={}
                for plugin in cfg['plugins']:
                    src=plugin['src'];url=src if src.startswith('https://') else base+src
                    file=Path(os.environ['OSCT_TEST_PUBLISHED_CODE'])/folder.name/Path(urlsplit(src).path).name
                    full=sha(file.read_bytes());assert file.name=='plugin-'+full[:12]+'.js'
                    mirror[url]=str(file)
                assert len(mirror)==row['plugins']
                historical=dict(format='osct-export',formatVersion=2,experience=row['experience'],configuration=json.loads(raw),files=read(folder/'files.json'),assetsBase=base)
                archive=tmp/'baseline.json';normalized=tmp/'normalized.json'
                archive.write_text(json.dumps(historical),encoding='utf8')
                subprocess.run(['node',HERE/'reentry.mjs','published-baseline',archive,normalized],check=True,timeout=30)
                payload=read(normalized)
                verify(row['experience'],historical,{k:payload[k] for k in ('configuration','files','assetsBase','sources')},[],row['scenes'],media,mirror)
    finally:
        server.terminate();server.wait(5)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='osct387-http-') as tmp:run(Path(sys.argv[1]),sys.argv[2],Path(sys.argv[3]),Path(tmp))
