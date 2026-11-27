"""Run from the checkout root. The optional directory contains the privately pinned #387 corpus."""
import base64
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import zipfile

ROOT=Path(__file__).resolve().parents[3]
FIX=ROOT/"fixtures/sound-migration"
CLI=["php",str(ROOT/"server/tools/sound-migration/dry-run.php")]
FOLDER=["node",str(ROOT/"scripts/src/sound-migration-dry-run.mjs")]
SOURCE="fixtures/sound-lab/plugins/sampler/index.ts"
sha=lambda b:hashlib.sha256(b).hexdigest()
load=lambda p:json.loads(Path(p).read_bytes())
def dump(p,value):
    p.write_bytes(json.dumps(value,ensure_ascii=False).encode())
    return p

def run(args,expected):
    result=subprocess.run(args,capture_output=True,cwd=ROOT,timeout=45)
    if result.returncode!=expected: raise AssertionError((args,result.returncode,result.stderr[-600:],result.stdout[:350]))
    return result.stdout

def repeated(args,status):
    first=run(args,status)
    assert first==run(args,status)
    return load_bytes(first)

def load_bytes(data):
    return json.loads(data)

def database(path, book):
    """A disposable projection of the draft tables, with published and historical sentinel bytes."""
    cfg=book['configuration']
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript('''
          create table experiences(id,experience_json,content_schema,plugins_json,assets_base);
          create table scenes(experience_id,id,data_json); create table entries(experience_id,id,data_json);
          create table targets(experience_id,entry_id,data_json); create table entities(experience_id,ref,data_json);
          create table plugins(experience_id,id,source,files_json);
          create table history(bytes); insert into history values('keep original');
        ''')
        key=cfg['experience']['id']
        db.execute("insert into experiences values(?,?,?,?,?)",(key,json.dumps(cfg['experience']),cfg['version']['schema'],json.dumps(cfg.get('plugins',[])),''))
        for scene in cfg.get('scenes',[]): db.execute('insert into scenes values(?,?,?)',(key,scene['id'],json.dumps(scene)))
        for entry in cfg.get('entries',[]):
            data=entry.copy()
            if 'target' in data: db.execute('insert into targets values(?,?,?)',(key,entry['id'],json.dumps(data.pop('target'))))
            db.execute('insert into entries values(?,?,?)',(key,entry['id'],json.dumps(data)))
        for ref,node in cfg.get('entities',{}).items(): db.execute('insert into entities values(?,?,?)',(key,ref,json.dumps(node)))
        for plugin in book.get('sources',[]):
            files={f['name']:f['text'] for f in plugin['files']}
            db.execute('insert into plugins values(?,?,?,?)',(key,plugin['id'],files.pop('index.ts'),json.dumps([dict(name=n,text=t) for n,t in files.items()])))

def parity(tmp,name,export,db,book,proof,status):
    src=[*FOLDER,'--export',export]; sql=[*CLI,'db',db,book]
    if proof:
        src.append(proof);sql.append(proof)
    dbhash=sha(db.read_bytes());exphash=sha(export.read_bytes())
    r=repeated(src,status)
    assert r==repeated(sql,status),name
    assert run(src,status)==run(sql,status),name+' serialized report'
    assert dbhash==sha(db.read_bytes()) and exphash==sha(export.read_bytes())
    return r

def historical(tmp,matrix):
    for h in matrix['historical']:
        folder=tmp/h['schema'];folder.mkdir()
        arc=folder/'fixture.zip'
        run(['git','archive','-o',arc,h['commit'],'fixtures/sound-lab'],0)
        with zipfile.ZipFile(arc) as z: z.extractall(folder)
        for path,digest in h['files'].items(): assert sha((folder/path).read_bytes())==digest
        src=folder/'fixtures/sound-lab'
        parent=dump(folder/'parent.json',{'experience':{'id':'sound-lab'},'version':{'schema':h['schema']}})
        cmd=[*FOLDER,src,parent]
        pending=repeated(cmd,2)
        claims={}
        # These exact reviewed historical source trees establish provenance for this fixture only.
        if h['schema'] in ('6.5','6.6'):
            claims={t:[{'kind':'historical-engine'}] for t in ('sampler','lfo')}
        else:
            for id,typ in [('sampler','librarySampler'),('lfo','libraryLfo'),('voice-sidechain','voiceSidechain')]:
                if id not in pending['files']:continue
                f=pending['files'][id]
                claims[typ]=[dict(kind='factory-source',id=id,canonical=f['canonical'],sourceSha256=f['entryLfSha256'])]
        proof=dump(folder/'proof.json',dict(inventorySha256=pending['inventorySha256'],claims=claims))
        result=repeated([*cmd,proof],0)
        sampler=[c['after'] for c in result['changes'] if c['after']['module']=='sampler']
        assert sampler and all(x.get('compatProfile')==('sampler-v1-4s' if h['schema']!='6.10' else None) for x in sampler)
        assert all(sha((folder/path).read_bytes())==digest for path,digest in h['files'].items())
        print('historical',h['schema'],len(result['changes']))

def synthetic(tmp):
    vectors=load(FIX/'provider-identity.json')
    cases=[c for c in vectors['cases'] if c['input'].get('schema') in ('6.7','6.10') and c['input'].get('type')=='librarySampler']
    for index,case in enumerate(cases):
        facts=case['input'];raw=run(['git','show',facts['sourceCommit']+':'+SOURCE],0)
        assert sha(raw)==facts['rawSha256']
        project=vectors['canonicalSource']['files']
        sources=[dict(id='sampler',files=[dict(name='index.ts',text=raw.decode())]),
                 dict(id='mine',files=[dict(name=n,text=t) for n,t in project.items()])]
        scene={'id':'stage','logic':{'sound':{'modules':{'s':{'module':'librarySampler','values':{'length':1.8,'tiny':1e-8,'small':1e-6}},
                    'copy':{'module':'samplerCopy1'}},'links':[]}}}
        conf={'version':{'schema':'6.5'},'experience':{'id':'case'},'scenes':[scene]}
        data={'configuration':conf,'sources':sources};export=dump(tmp/f'case{index}.json',data);db=tmp/f'case{index}.sqlite';database(db,data)
        pending=parity(tmp,'pending',export,db,'case',None,2)
        assert pending['files']['mine']['canonical']==vectors['canonicalSource']['canonicalSha256']
        claims={'librarySampler':[dict(kind='factory-source',id='sampler',canonical=pending['files']['sampler']['canonical'],sourceSha256=sha(raw))],
                'samplerCopy1':[dict(kind='project',id='mine',canonical=pending['files']['mine']['canonical'])]}
        ev=dict(inventorySha256=pending['inventorySha256'],claims=claims)
        proof=dump(tmp/'proof.json',ev)
        result=parity(tmp,'verified',export,db,'case',proof,0)
        after={c['path'].split('/')[-1]:c['after'] for c in result['changes']}
        assert after['s']['values']==scene['logic']['sound']['modules']['s']['values'] and after['s'].get('compatProfile')==case['expected'].get('compatProfile')
        assert after['copy']['providerRef']=={'kind':'project','id':'mine'}
        stale={**ev,'inventorySha256':'0'*64}
        dump(proof,stale)
        assert parity(tmp,'stale parent',export,db,'case',proof,2)['conflicts'][0]['reason']=='stale-parent-inventory'
        claims['librarySampler'].append({'kind':'historical-engine'})
        dump(proof,ev);assert parity(tmp,'collision',export,db,'case',proof,2)['conflicts'][0]['reason']=='ambiguous-provider'
    # Bind a recovery decision to both artifacts, the pinned origin and the entire recorded spec.
    source=run(['git','show',cases[0]['input']['sourceCommit']+':'+SOURCE],0)
    code=b'export const historicalFixture = true;'
    spec={'description':'Fixture','interface':{}}
    origin='/assets/content/plugins/frozen/fixture.js'
    plugin=dict(id='frozen',src=origin,registered=dict(soundModules={'librarySampler':spec}))
    conf=dict(version={'schema':'6.7'},experience={'id':'compiled','logic':{'sound':{'modules':{'voice':{'module':'librarySampler'}}}}},plugins=[plugin])
    data=dict(configuration=conf,sources=[]);export=dump(tmp/'compiled.json',data);db=tmp/'compiled.sqlite';database(db,data)
    pending=parity(tmp,'compiled unknown',export,db,'compiled',None,2)
    assert pending['conflicts'][0]['reason']=='quarantine-compiled-provider'
    tuple_=dict(origin=origin,type='librarySampler',bundle='osct',version='historical-fixture',item='sampler',canonicalArtifactSourceSha256=sha(source),
                executableSha256=sha(code),interfaceSha256=sha(json.dumps(spec,sort_keys=True,separators=(',',':')).encode()))
    ev=dict(inventorySha256=pending['inventorySha256'],claims={'librarySampler':[dict(kind='compiled-only',id='frozen')]},recovery={'frozen':tuple_},
            sourceArtifacts={sha(source):base64.b64encode(source).decode()},executables={origin:base64.b64encode(code).decode()})
    proof=dump(tmp/'recovery.json',ev)
    assert parity(tmp,'compiled recovered',export,db,'compiled',proof,0)['changes'][0]['after']['compatProfile']=='sampler-v1-4s'
    for table,key in [('executables',origin),('sourceArtifacts',sha(source))]:
        valid=ev[table][key]
        for bad in ('!'+valid,valid+' ',valid+'=',123,None):
            ev[table][key]=bad
            dump(proof,ev)
            report=parity(tmp,'malformed '+table,export,db,'compiled',proof,2)
            assert report['conflicts']==[dict(path='/experience/logic/sound/modules/voice',type='librarySampler',reason='quarantine-compiled-provider')]
        ev[table][key]=valid
    ev['executables'][origin]=base64.b64encode(b'drift').decode();dump(proof,ev)
    assert parity(tmp,'compiled drift',export,db,'compiled',proof,2)['conflicts'][0]['reason']=='quarantine-compiled-provider'
    conf['version']['schema']='99.0';future=dump(tmp/'future.json',data)
    assert repeated([*CLI,'source',future],2)['conflicts'][0]['reason']=='unsupported-schema'

def macro(tmp):
    for field,extra in [('plain',{}),('profile',{'compatProfile':'sampler-v1-4s'}),('ref',{'providerRef':{'kind':'factory','item':'sampler'}})]:
        placement={'module':'macro',**extra}
        data={'configuration':{'version':{'schema':'6.5'},'experience':{'id':'macro','logic':{'sound':{'modules':{'control':placement}}}}}}
        export=dump(tmp/(field+'.json'),data);db=tmp/(field+'.sqlite');database(db,data)
        report=parity(tmp,field,export,db,'macro',None,2 if extra else 0)
        assert report['changes']==[]
        assert report['conflicts']==([dict(path='/experience/logic/sound/modules/control',type='macro',reason='unexpected-candidate-placement')] if extra else [])


def pinned(tmp,inputs,matrix):
    db=inputs/'drafts.sqlite'
    assert sha(db.read_bytes())==matrix['localDatabaseSha256']
    for book,row in matrix['localDrafts'].items():
        export=inputs/(book+'.json');assert sha(export.read_bytes())==row['exportSha256']
        proof=dump(tmp/(book+'-parent.json'),repeated([*CLI,'parent',db,book],0))
        report=parity(tmp,book,export,db,book,proof,2)
        folder=tmp/(book+'-archive')
        run(['php',ROOT/'scripts/test/sound-migration/export-copy.php',export,folder],0)
        before={p:sha(p.read_bytes()) for p in folder.rglob('*') if p.is_file()}
        archive=repeated([*FOLDER,folder,export,proof],2)
        # The editable archive normalizes CRLF. Compare semantics separately from raw file hashes.
        assert {k:v for k,v in report.items() if k!='files'}=={k:v for k,v in archive.items() if k!='files'}
        assert all(archive['files'][key]['canonical']==f['canonical'] for key,f in report['files'].items())
        assert before=={p:sha(p.read_bytes()) for p in folder.rglob('*') if p.is_file()}
        print(book,len(report['conflicts']),'blocked placements; JSON/DB/YAML parity')
    for row in matrix['published']:
        p=inputs/(row['build']+'.json');assert sha(p.read_bytes())==row['configSha256']
        conf=load(p);db=tmp/(row['build']+'.sqlite');database(db,dict(configuration=conf))
        report=parity(tmp,row['build'],p,db,row['experience'],None,0)
        assert not report['changes'] and report['placementCount']==0 and len(conf['scenes'])==row['scenes']
        print(row['experience'],row['build'],row['scenes'],'published scenes unchanged')

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='osct387-plan-') as name:
        tmp=Path(name);matrix=load(FIX/'inputs.json')
        synthetic(tmp);macro(tmp);historical(tmp,matrix)
        if len(sys.argv)>1:pinned(tmp,Path(sys.argv[1]).resolve(),matrix)
        print('Dry-run parity passed')
