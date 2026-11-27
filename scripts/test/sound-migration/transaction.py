"""Disposable-only #387 transaction tests. MariaDB runs in a fresh loopback container with a tmpfs data directory."""
import base64
import hashlib
import io
import wave
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing, contextmanager
from shutil import copytree

ROOT=Path(__file__).resolve().parents[3]
HERE=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()
load=lambda p:json.loads(p.read_bytes())
def write(p,obj):p.write_bytes(json.dumps(obj,ensure_ascii=False).encode())
def checked(args,**kw):
    p=subprocess.run(args,capture_output=True,cwd=ROOT,timeout=90,**kw)
    if p.returncode:raise AssertionError(p.stderr.decode(errors='replace')[-2200:])
    return p.stdout

@contextmanager
def instance(driver,scratch):
    nonce=secrets.token_hex(16);(scratch/'nonce').write_text(nonce)
    env={k:v for k,v in os.environ.items() if not k.startswith('OSCT_DB_')}
    if driver=='sqlite':
        env['OSCT_DB_SQLITE_PATH']=str(scratch/'shadow.sqlite')
        yield env
        return
    name='candidate_387_'+nonce
    password=secrets.token_urlsafe(30)
    denv={**env,'MARIADB_ROOT_PASSWORD':password,'MARIADB_DATABASE':name}
    cid=checked(['docker','run','--rm','-d','--tmpfs','/var/lib/mysql','-p','127.0.0.1::3306',
        '-e','MARIADB_ROOT_PASSWORD','-e','MARIADB_DATABASE','mariadb:10.11.14'],env=denv).decode().strip()
    try:
        port=checked(['docker','port',cid,'3306/tcp']).decode().strip().split(':')[-1]
        env.update(OSCT_DB_HOST='127.0.0.1',OSCT_DB_PORT=port,OSCT_DB_NAME=name,OSCT_DB_USER='root',OSCT_DB_PASS=password)
        for _ in range(80):
            r=subprocess.run(['docker','exec','-e','MYSQL_PWD',cid,'mariadb','-h127.0.0.1','--protocol=TCP','-uroot',name,'-e','select 1'],
                             capture_output=True,env={**env,'MYSQL_PWD':password})
            if r.returncode==0:break
            time.sleep(.5)
        else:raise RuntimeError('Disposable database startup timed out')
        yield env
    finally:checked(['docker','stop',cid])

def synthetic(prep,root="resolved",revision="1dcf903c"):
    date='2026-11-27 00:00:00';actor='38700000-0000-4000-8000-000000000001'
    visual=load(prep/'visual.json');tone=load(prep/'visual.json.tone')
    source=checked(['git','show',revision+':fixtures/sound-lab/plugins/sampler/index.ts']).decode()
    def placement():return {'module':'librarySampler','values':{'length':1.8},'src':'/assets/content/a.wav'}
    def node():return {'type':'model','params':{},'assets':[],'components':[{'type':'sound',**placement()}]}
    def graph():return {'logic':{'rules':[],'sound':{'modules':{'voice':placement(),'project':{'module':'samplerCopy1'}},'links':[]}}}
    def row(**fields):return dict(experience_id=root,**fields)
    return {
        'users':[dict(id=actor,email='installer@example.test',created_at=date,updated_at=date,confirmed_at=date)],
        'user_roles':[dict(user_id=actor,role_id=2,granted_at=date)],
        'experiences':[dict(id=root,title='Fixture',experience_json=json.dumps({'id':root,'title':'Sampler fixture',**graph()}),content_schema='6.7',
            initial_scene='stage',assets_base='',files_json='{}',created_at=date,updated_at=date)],
        'scenes':[row(id='stage',label='Stage',position=0,data_json=json.dumps({'id':'stage','label':'Stage','surfaces':[dict(id='surface',widthMm=100,heightMm=100,place=dict(x=0,y=0,z=0,rx=0,ry=0,rz=0))],**graph()}))],
        'entries':[row(id='page',scene_id='stage',position=0,category='video',title='Page',data_json='{"id":"page","category":"video","title":"Page","scene":"stage","body":"","tags":[]}')],
        'targets':[row(id='screen',entry_id='page',image_src='a.jpg',data_json=json.dumps({'id':'screen','imageSrc':'a.jpg','entity':node()}))],
        'entities':[row(ref='body',position=0,type='model',data_json=json.dumps(node()))],
        'plugins':[row(id='sampler',source=source,created_at=1,updated_at=1),
                   row(id=visual['id'],source=visual['text'],created_at=1,updated_at=1),
                   row(id=tone['id'],source=tone['text'],created_at=1,updated_at=1)],
        'changes':[row(id='original-change-'+root,kind='plugin',ref='project-visual',before_json='null',after_json='"retained"',created_at=1)]}

def real_inputs(db):
    # Use all rows of the two pinned redacted experiences. Auth tables in the copy are empty.
    with closing(sqlite3.connect(db.resolve().as_uri()+'?mode=ro',uri=True)) as conn:
        conn.row_factory=sqlite3.Row
        return {t:[dict(r) for r in conn.execute('select * from "'+t+'"')] for (t,) in
            conn.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name<>'roles'")}

def wait_file(p):
    for _ in range(200):
        if p.exists():return
        time.sleep(.05)
    raise AssertionError('Handshake timeout: '+p.name)

def scenario(driver,prep,pinned=None):
  with tempfile.TemporaryDirectory(prefix='osct387-shadow-') as name:
    s=Path(name)
    copytree(prep/'artifacts',s/'artifacts');(s/'package').write_bytes((prep/'package').read_bytes())
    with instance(driver,s) as env:
      prefix=['php']+(['-d','extension=pdo_mysql'] if driver=='mysql' else [])+[str(HERE/'apply-worker.php'),driver,str(s)]
      def job(*args):return subprocess.Popen([*prefix,*args],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=ROOT)
      def call(*args,fail=None):
        proc=job(*args);out,err=proc.communicate(timeout=30)
        if fail:
            assert proc.returncode and fail in err.decode(errors='replace'),(args,out[:100],err[-600:])
        else:assert proc.returncode==0,(args,err[-600:])
        return out
      def obj(*args):return json.loads(call(*args))
      call('bootstrap')
      seed=real_inputs(pinned) if pinned else synthetic(prep)
      if not pinned:
        wide=synthetic(prep,"wide","0e9c236d")
        # The wide book also uses an immutable compiled-only original. Bind its real bytes and Interface to the origin.
        pack=load(prep/'artifacts'/(prep/'package').read_text().strip())
        side=next(item for item in pack['items'] if item['id']=='voice-sidechain')
        origin='https://example.invalid/base/assets/content/plugins/voice-sidechain/plugin-'+side['code'][:12]+'.js'
        wide['experiences'][0]['plugins_json']=json.dumps([dict(id='voice-sidechain',src=origin,registered={'soundModules':side['receipt']['soundModules']})])
        data=json.loads(wide['scenes'][0]['data_json'])
        data['logic']['sound']['modules']['detector']={'module':'voiceSidechain'}
        wide['scenes'][0]['data_json']=json.dumps(data)
        for table,rows in wide.items():
            if table not in ('users','user_roles'):seed[table].extend(rows)
      if not pinned:
        for entity in seed['entities']:
          book=entity['experience_id']
          after=entity['data_json'];before=json.loads(after)
          before['components'][0]['values']['length']=0.75
          seed['changes'].append(dict(id='historical-entity-'+book,experience_id=book,kind='entity',ref='body',
             before_json=json.dumps(before),after_json=after,created_at=2))
      if not pinned:
        for exp in seed['experiences']:
          historical=json.loads(exp['experience_json'])
          historical['logic']['sound']['modules']['voice']['values']['length']=0.625
          exp['experience_json']=json.dumps(historical)
      write(s/'seed.json',seed);call('load');write(s/'proofs.json',{})
      if not pinned:
        for exp in seed['experiences']:call('historical-logic',exp['id'])
      baseline=call('dump')
      if pinned:
        for book in ('demo','sound-lab'):
          checked(['node',HERE/'reentry.mjs','blocked',pinned.parent/(book+'.json')],env=env)
        plan=obj('plan');write(s/'plan.json',plan)
        assert set(plan['blocked'])=={'sound-lab','demo'}
        for book in plan['blocked'].values():assert len([c for c in book if 'path' in c])==4
        call('apply',fail='Unresolved shadow inventory')
        assert call('dump')==baseline
        print(driver,'pinned Demo and Sound lab blocked with zero writes',flush=True);return
      root='resolved';visual=load(prep/'visual.json')
      evidence=obj('parent',root)
      text=seed['plugins'][0]['source'].encode()
      canonical=sha((8).to_bytes(4,'big')+b'index.ts'+len(text).to_bytes(4,'big')+text)
      evidence.update(claims={'librarySampler':[dict(kind='factory-source',id='sampler',canonical=canonical,sourceSha256=sha(text))]})
      write(s/'proofs.json',{root:evidence})
      assert any(c.get('reason')=='pending-project-registration' for c in obj('plan')['blocked'][root])
      evidence['projectRuns']={visual['id']:{k:visual[k] for k in ('canonical','receiptArtifact')}}
      tone=load(prep/'visual.json.tone')
      evidence['claims']['samplerCopy1']=[dict(kind='project',id=tone['id'],canonical=tone['canonical'])]
      evidence['projectRuns'][tone['id']]={k:tone[k] for k in ('canonical','receiptArtifact')}
      proofs={root:evidence}
      extra=obj('parent','wide')
      wide_source=wide['plugins'][0]['source'].encode()
      wide_fp=sha((8).to_bytes(4,'big')+b'index.ts'+len(wide_source).to_bytes(4,'big')+wide_source)
      extra.update(claims={'librarySampler':[dict(kind='factory-source',id='sampler',canonical=wide_fp,sourceSha256=sha(wide_source))]},
                   projectRuns=evidence['projectRuns'])
      extra['claims']['samplerCopy1']=evidence['claims']['samplerCopy1']
      extra['claims']['voiceSidechain']=[{'kind':'compiled-only','id':'voice-sidechain'}]
      extra.update(recovery={'voice-sidechain':dict(origin=origin,type='voiceSidechain',bundle='osct',version='1.0.0',item='voice-sidechain',
        canonicalArtifactSourceSha256=side['source'],executableSha256=side['code'],interfaceSha256=sha(json.dumps(side['receipt']['soundModules']['voiceSidechain'],
        sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()))},executables={origin:base64.b64encode((prep/'artifacts'/side['code']).read_bytes()).decode()},
        sourceArtifacts={side['source']:base64.b64encode((prep/'artifacts'/side['source']).read_bytes()).decode()})
      proofs['wide']=extra;write(s/'proofs.json',proofs)
      for book in proofs:
        (s/(book+'.export')).write_bytes(call('archive-fixture',book))
      plan=obj('plan');assert not plan['blocked'],plan['blocked']
      for future in ('6.11','6.12','7.0'):
        call('version-fixture',future);state=call('dump')
        matched={**proofs,root:{**evidence,**obj('parent',root)}};write(s/'proofs.json',matched)
        rejected=obj('plan');assert any(c['reason']=='unsupported-schema' for c in rejected['blocked'][root])
        write(s/'plan.json',rejected);call('apply',fail='Unresolved shadow inventory')
        assert call('dump')==state
      call('version-fixture',plan['books'][root]['oldSchema']);write(s/'proofs.json',proofs)
      write(s/'plan.json',plan);assert call('dump')==baseline
      # A positive no-sound run cannot satisfy a forged project claim on an active sampler placement.
      wrong={**evidence,'claims':{'librarySampler':[dict(kind='project',id=visual['id'],canonical=visual['canonical'])]}}
      write(s/'proofs.json',{**proofs,root:wrong})
      bad=obj('plan');assert any(c['reason']=='placement-project-receipt-mismatch' for c in bad['blocked'][root])
      write(s/'plan.json',bad);call('apply',fail='Unresolved shadow inventory');assert call('dump')==baseline
      def check_reader(decl,updates,reason):
        write(s/'reader.json',[decl]);call('reader-fixture')
        before=call('dump')
        current={**evidence,**updates,**obj('parent',root)}
        write(s/'proofs.json',{**proofs,root:current})
        result=obj('plan')
        assert set(result['blocked'])=={root} and {c['reason'] for c in result['blocked'][root]}=={reason},result['blocked']
        write(s/'plan.json',result);call('apply',fail='Unresolved shadow inventory')
        assert call('dump')==before
      # The imported executable supplies a type which its same-ID editable visual plugin never registered.
      empty=load(prep/'visual.json.empty');pid=tone['id']
      (s/'source.ts').write_bytes(empty['text'].encode());call('source-fixture',pid)
      reader_origin='https://example.invalid/project-tone.js'
      previous=load(prep/'artifacts'/tone['receiptArtifact'])
      reader_run=dict(id=pid,origin=reader_origin,candidatePackage=previous['candidatePackage'],
                      codeHash=previous['codeHash'],soundModules=previous['soundModules'])
      receipt=json.dumps(reader_run).encode();key=sha(receipt);(s/'artifacts'/key).write_bytes(receipt)
      check_reader(dict(id=pid,src=reader_origin,registered=dict(soundModules=previous['soundModules'])),
        dict(claims={**evidence['claims'],'samplerCopy1':[dict(kind='project',id=pid,canonical=empty['canonical'])]},
             projectRuns={**evidence['projectRuns'],pid:{k:empty[k] for k in ('canonical','receiptArtifact')}},
             readerRuns={pid:dict(receiptArtifact=key,origin=reader_origin,codeHash=previous['codeHash'])}),
        'placement-project-receipt-mismatch')
      (s/'source.ts').write_bytes(tone['text'].encode());call('source-fixture',pid)
      for editable,imported,editable_claim in [(text,wide_source,evidence['claims']['librarySampler']),
                                              (wide_source,text,extra['claims']['librarySampler'])]:
        (s/'source.ts').write_bytes(editable);call('source-fixture','sampler')
        historical=pack['historical'][sha(imported)]
        modules={'librarySampler':historical['spec']}
        # The same factory sampler item was compiled with different effective Interfaces.
        code=historical['code'];source=sha(imported)
        recovery=dict(origin=reader_origin,type='librarySampler',bundle='osct',version='1.0.0',item='sampler',
          canonicalArtifactSourceSha256=source,executableSha256=code,
          interfaceSha256=sha(json.dumps(historical['spec'],sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()))
        check_reader(dict(id='sampler',src=reader_origin,registered=dict(soundModules=modules)),
          dict(claims={**evidence['claims'],'librarySampler':editable_claim},recovery={'sampler':recovery},executables={reader_origin:base64.b64encode((prep/'artifacts'/code).read_bytes()).decode()},
               sourceArtifacts={source:base64.b64encode(imported).decode()}),'editable-reader-interface-conflict')
      (s/'source.ts').write_bytes(text);call('source-fixture','sampler')
      write(s/'reader.json',[]);call('reader-fixture');assert call('dump')==baseline
      write(s/'proofs.json',proofs);write(s/'plan.json',plan)
      for mutation,undo in [('add','remove'),('edit','reset'),('receipt','unreceipt')]:
        call('mutation',mutation);before=call('dump')
        call('apply',fail='Stale plan');assert before==call('dump');call('mutation',undo)
      # Plan with an additional child, remove it, attempt the stale plan, restore the original plan.
      call('mutation','add');write(s/'plan.json',obj('plan'));call('mutation','remove')
      call('apply',fail='Stale plan');assert call('dump')==baseline;write(s/'plan.json',plan)
      prior=job('ahead');wait_file(s/'ahead')
      blocked=job('apply');time.sleep(.3);assert blocked.poll() is None
      (s/'drain').touch();assert prior.wait(timeout=8)==0
      _,err=blocked.communicate(timeout=8);assert blocked.returncode and b'Stale plan' in err
      call('mutation','reset');assert call('dump')==baseline
      artifact=s/'artifacts'/load(s/'artifacts'/(s/'package').read_text().strip())['items'][0]['code']
      good=artifact.read_bytes();artifact.write_bytes(good+b' ')
      call('apply',fail='corrupt pinned artifact');artifact.write_bytes(good);assert call('dump')==baseline
      for point in ['after-providers','before-schema','before-commit']:
        call('apply',point,fail='Injected failure');assert call('dump')==baseline
      applying=job('apply','hold');wait_file(s/'locked')
      writer=job('writer');time.sleep(.3);assert writer.poll() is None
      (s/'release').touch();out,err=applying.communicate(timeout=8)
      assert applying.returncode==0 and out==b'applied',err
      assert writer.wait(timeout=8)==0;call('mutation','reset')
      saved=obj('dump')
      assert len(saved['factory_originals'])==6 and len(saved['factory_installs'])==2 and len(saved['changes'])==8
      assert all(row['content_schema']=='candidate-387' for row in saved['experiences'])
      assert json.loads(next(row['plugins_json'] for row in saved['experiences'] if row['id']=='wide'))==[]
      detector=json.loads(next(row['data_json'] for row in saved['scenes'] if row['experience_id']=='wide'))['logic']['sound']['modules']['detector']
      assert detector['providerRef']=={'kind':'factory','bundle':'osct','item':'voice-sidechain'}
      assert call('apply')==b'already-applied' and obj('plan')==plan and obj('dump')==saved
      for table,col in [('experiences','experience_json'),('scenes','data_json'),('targets','data_json'),('entities','data_json')]:
        for row in saved[table]:
          data=json.loads(row[col])
          target=data['logic']['sound']['modules']['voice'] if 'logic' in data else data.get('entity',data)['components'][0]
          assert (target['module'],target['providerRef'],target['src'])==('sampler',{'kind':'factory','bundle':'osct','item':'sampler'},'/assets/content/a.wav')
          assert target.get('compatProfile')==('sampler-v1-4s' if row.get('experience_id',row.get('id'))=='resolved' else None)
      package=load(s/'artifacts'/(s/'package').read_text().strip())
      for pin in package['items']:
        for row in (p for p in saved['plugins'] if p['id']==pin['id']):
          assert sha(row['source'].encode())==pin['source'] and json.loads(row['sound_record_json'])==pin['receipt']
          assert row['updated_by']=='38700000-0000-4000-8000-000000000001'
      for row in (p for p in saved['plugins'] if p['id']==tone['id']):
        old=next(p for p in json.loads(baseline)['plugins'] if p['id']==tone['id'] and p['experience_id']==row['experience_id'])
        assert {**row,'sound_record_json':None}==old
        assert json.loads(row['sound_record_json'])['soundModules']=={'samplerCopy1':{'description':'Project tone','interface':{}}}
      assert next(p for p in saved['plugins'] if p['id']==visual['id'])==next(p for p in json.loads(baseline)['plugins'] if p['id']==visual['id'])
      for book in proofs:
        for kind in ('entity','logic'):
          history=next(row for row in saved['changes'] if row['kind']==kind and row['experience_id']==book)
          write(s/'historical-row.json',history)
          archive_hash=sha((s/(book+'.export')).read_bytes())
          pins={side:dict(kind=history['kind'],ref=history['ref'],rowHash=sha(history[side].encode()),archiveHash=archive_hash)
                for side in ('before_json','after_json')}
          write(s/'reentry-authority.json',dict(id=book,history=pins,archiveHash=sha((s/(book+'.export')).read_bytes()),
            proof=proofs[book],approved=plan['books'][book],providers=[
              dict(id=item['id'],owner={'kind':'factory','bundle':'osct','item':item['id']},codeHash=item['code'],
                   soundModules=item['receipt']['soundModules']) for item in package['items']]+[
              dict(**load(s/'artifacts'/artifact),owner={'kind':'project','id':pid})
              for slot,artifact in plan['books'][book]['attestations'].items()
              for origin,pid in [slot.split('/',1)] if origin=='source']))
          checked(['node',HERE/'reentry.mjs','resolved' if kind=='logic' else 'history-only',s/(book+'.export'),s/'reentry-authority.json',s/'artifacts'],env=env)
          if kind=='logic' and driver=='sqlite' and os.environ.get('OSCT_TEST_RELEASE_PINS'):
            result=checked([sys.executable,'-B',HERE/'release-http.py',s,book,os.environ['OSCT_TEST_RELEASE_PINS']],env=env)
            print(result.decode().strip(),flush=True)
          result=obj('restore-row',book,history['id'])
          assert result['plan']['counts']['revert']==1,result
          restored=obj('dump')
          target=json.loads(next(r['data_json'] for r in restored['entities'] if r['experience_id']==book))['components'][0]
          if kind=='logic':
            exp=next(r for r in restored['experiences'] if r['id']==book)
            target=json.loads(exp['experience_json'])['logic']['sound']['modules']['voice']
          assert target['values']['length']==(0.625 if kind=='logic' else 0.75)
          assert target['providerRef']==dict(kind='factory',bundle='osct',item='sampler')
          assert target.get('compatProfile')==('sampler-v1-4s' if book=='resolved' else None)
          assert next(r for r in restored['changes'] if r['id']==history['id'])==history
          assert next(r for r in restored['changes'] if r['id']==result['written'][0])['reverts']==history['id']
      print(driver,'historical import, repeat, restore, revert and fresh candidate provider dispatch passed',flush=True)
      print(driver,'stale membership, drift, two writer fences, three rollback points, retry and repeat passed',flush=True)

@contextmanager
def published_media():
  wav=io.BytesIO()
  with wave.open(wav,'wb') as sample:
    sample.setparams((1,2,8000,0,'NONE','PCM'))
    sample.writeframes(b'\x00\x20'*512)
  data=wav.getvalue()
  class Media(BaseHTTPRequestHandler):
    def do_GET(self):
      if self.path!='/published/build-17/assets/content/a.wav':
        self.send_error(404);return
      self.send_response(200);self.send_header('Content-Type','audio/wav')
      self.send_header('Access-Control-Allow-Origin','*');self.end_headers();self.wfile.write(data)
    def log_message(self,*args):pass
  with ThreadingHTTPServer(('127.0.0.1',0),Media) as server:
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    os.environ['OSCT_TEST_MEDIA_BASE']=f'http://127.0.0.1:{server.server_port}/published/build-17'
    os.environ['OSCT_TEST_MEDIA_SHA256']=sha(data)
    try:yield
    finally:server.shutdown();thread.join()

if __name__=='__main__':
  pins=load(ROOT/'fixtures/sound-migration/inputs.json')
  pinned=Path(sys.argv[1])/'drafts.sqlite' if len(sys.argv)>1 else None
  if pinned:assert sha(pinned.read_bytes())==pins['localDatabaseSha256']
  with published_media(), tempfile.TemporaryDirectory(prefix='osct387-package-') as name:
    prep=Path(name)
    (prep/'package').write_bytes(checked(['node',HERE/'prepare-artifacts.mjs',prep/'artifacts',prep/'visual.json']))
    print('Pinned candidate artifact receipt', (prep/'package').read_text().strip(),flush=True)
    for driver in sys.argv[2:] or ['sqlite','mysql']:
      scenario(driver,prep)
      if pinned:scenario(driver,prep,pinned)
  if pinned:assert sha(pinned.read_bytes())==pins['localDatabaseSha256']
