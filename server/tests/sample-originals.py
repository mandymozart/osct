"""Focused HTTP proof for private sample bytes on two local editable revisions."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import wave

ROOT = Path(__file__).resolve().parents[1]
BOOT = """spl_autoload_register(static function($class) { require 'api/src/'.$class.'.php'; });"""
RETAIN = BOOT + """
$_SERVER['HTTP_AUTHORIZATION']='Bearer '.getenv('TEST_SESSION');
SampleOriginals::retain($argv[1], $argv[2], file_get_contents('php://stdin'));
"""


def run(folder):
    database = Path(folder) / "private.sqlite"
    env = dict(os.environ, OSCT_LOG_PATH=str(Path(folder)/"error.log"), OSCT_CONTENT_STORE="local", OSCT_CONTENT_STORE_DIR=str(Path(folder)/"store"), OSCT_DB_SQLITE_PATH=str(database), OSCT_CONFIG_FILE=str(Path(folder) / "absent.php"))
    subprocess.run(["php", "-r", BOOT + "Db::pdo();"], cwd=ROOT, env=env, check=True)
    db = sqlite3.connect(database)
    accounts = []
    for book in ("origin", "destination"):
        user, asset, revision = [str(uuid.uuid4()) for _ in range(3)]
        token = secrets.token_hex(32)
        db.execute("INSERT INTO users(id,email,created_at,confirmed_at,updated_at) VALUES(?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (user, book+"@example.test"))
        db.execute("INSERT INTO user_roles(user_id,role_id,granted_at) SELECT ?,id,CURRENT_TIMESTAMP FROM roles WHERE name='editor'", (user,))
        db.execute("INSERT INTO sessions(id,user_id,token_hash,created_at,last_used_at) VALUES(?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (str(uuid.uuid4()),user,hashlib.sha256(token.encode()).hexdigest()))
        db.execute("INSERT INTO experiences(id,title,experience_json,initial_scene,files_json,content_schema,created_at,updated_at) VALUES(?,?,'{}','scene','{}','6.10',0,0)", (book,book))
        db.execute("INSERT INTO assets(id,experience_id,name,kind,mime,size,sha256,path,url,created_at,updated_at) VALUES(?,?,'clip','audio','audio/mpeg',1,'x','clip.mp3','clip.mp3',0,0)", (asset,book))
        db.execute("INSERT INTO asset_versions(id,asset_id,version,path,url,size,sha256,mime,created_by,created_at) VALUES(?,?,1,'clip.mp3','clip.mp3',1,'x','audio/mpeg',?,0)", (revision,asset,user))
        accounts.append((book,user,asset,revision,token))
    db.commit()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        address = "127.0.0.1:"+str(sock.getsockname()[1])
    server = subprocess.Popen(["php","-S",address,"-t",".","api/index.php"],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        def get(account, token):
            book,_,asset,_,_ = account
            req=urllib.request.Request(f"http://{address}/api/editor/experiences/{book}/assets/{asset}/versions/1/original")
            if token:
                req.add_header("Authorization","Bearer "+token)
            try:
                response=urllib.request.urlopen(req,timeout=3)
            except urllib.error.HTTPError as error:
                response=error
            with response:
                return response.status,response.headers,response.read()
        for _ in range(50):
            try:
                get(accounts[0],None)
                break
            except urllib.error.URLError:
                time.sleep(.05)
        stream=io.BytesIO()
        with wave.open(stream,"wb") as wav:
            wav.setparams((2,2,44100,0,"NONE",""))
            wav.writeframes(bytes(range(256))*2049)
        source=stream.getvalue()
        def deposit(account, body):
            subprocess.run(["php","-r",RETAIN,account[3],"bühne take.wav"],input=body,cwd=ROOT,env=dict(env,TEST_SESSION=account[4]),check=True)
        a,b=accounts
        # The authenticated session cannot claim a revision deposited by the other account.
        refused=subprocess.run(["php","-r",RETAIN,a[3],"stolen.wav"],input=source,cwd=ROOT,
                               env=dict(env,TEST_SESSION=b[4]),stderr=subprocess.DEVNULL)
        assert refused.returncode and db.execute("SELECT COUNT(*) FROM sample_originals").fetchone()[0]==0
        deposit(a,source)
        status,headers,body=get(a,a[4])
        assert status==200 and body==source, (status,(Path(folder)/"error.log").read_text()[-800:])
        assert headers['Content-Digest']=='sha-256=:'+base64.b64encode(hashlib.sha256(source).digest()).decode()+':'
        assert "b%C3%BChne%20take.wav" in headers['Content-Disposition'] and 'no-store' in headers['Cache-Control']
        def upload_request(method, path, token, data=None):
            headers={"Authorization":"Bearer "+token}
            if isinstance(data,dict):
                headers["Content-Type"]="application/json"
                data=json.dumps(data).encode()
            else:
                headers["Content-Type"]="application/octet-stream"
            request=urllib.request.Request(f"http://{address}/api"+path,data=data,method=method,headers=headers)
            try:
                response=urllib.request.urlopen(request,timeout=10)
            except urllib.error.HTTPError as error:
                response=error
            with response:
                buf=response.read()
                return response.status,json.loads(buf) if buf else None

        def encode(original):
            mp3={}
            for level in (64,128,192):
                args=["ffmpeg","-hide_banner","-loglevel","error","-i","pipe:0","-c:a","libmp3lame",
                      "-b:a",str(level)+"k","-write_xing","0","-id3v2_version","0","-f","mp3","pipe:1"]
                mp3[level]=subprocess.run(args,input=original,stdout=subprocess.PIPE,check=True).stdout

            return mp3

        def stage(account, original, expected=None):
            mp3=encode(original)
            book,_,asset,_,token=account
            root=f"/editor/experiences/{book}/sample-imports"
            metadata={"filename":"bühne take.wav","frames":2049*64,"rate":44100,"channels":2}
            if expected:
                metadata.update(assetId=asset,expectedVersion=expected)
            status,attempt=upload_request("POST",root,token,metadata)
            assert status==201,(status,attempt)
            path=root+"/"+attempt["id"]
            assert upload_request("POST",path+"/finish",token)[0]==409
            assert upload_request("PUT",path+"/original",token,original)[0]==204
            assert upload_request("PUT",path+"/64",token,mp3[192])[0]==400
            for level,data in mp3.items():
                assert upload_request("PUT",path+"/"+str(level),token,data)[0]==204
            return lambda: upload_request("POST",path+"/finish",token)

        def install(account, original, expected=None):
            finish=stage(account,original,expected)
            status,res=finish()
            assert status==200,(status,res,(Path(folder)/"error.log").read_text()[-500:] if (Path(folder)/"error.log").exists() else "")
            assert finish()==(200,res)
            item=res["asset"]
            assert [x["level"] for x in item["levels"]]==[64,128,192] and item["url"]==item["levels"][1]["src"]
            return item

        item=install(a,source)
        sample=(a[0],a[1],item["id"],a[3],a[4])
        status,_,recovered=get(sample,a[4])
        assert status==200 and recovered==source
        graph={"modules":{"clip":{"module":"sampler","values":{"sample":item["url"]},"levels":item["levels"]}},"links":[]}
        db.execute("UPDATE experiences SET experience_json=? WHERE id=?", (json.dumps({"id":a[0],"title":"Proof","logic":{"rules":[],"sound":graph}},separators=(",",":")),a[0]))
        db.commit()
        proof=BOOT+"""
        $v=ContentVersion::assemble('origin',true);
        $export=Export::ofPublish('origin',$v,'local',gmdate('c'));
        $plan=ExportArchive::plan($export);
        echo json_encode(['files'=>$v['files'],'module'=>$v['configuration']->experience->logic->sound->modules->clip,
            'downloads'=>$plan['downloads'],'experience'=>$plan['texts']['experience.yaml'],'exportFiles'=>$export['files']]);
        """
        def published():
            return json.loads(subprocess.check_output(["php","-r",proof],cwd=ROOT,env=env))
        before=published()
        urls={l["src"] for l in item["levels"]}
        for level,path,digest in db.execute("SELECT level,path,sha256 FROM sample_renditions"):
            with urllib.request.urlopen(f"http://{address}/api/content/assets/{path}") as delivery:
                assert delivery.headers.get_content_type()=="audio/mpeg"
                assert hashlib.sha256(delivery.read()).hexdigest()==digest
        assert set(before["files"])==urls
        assert {entry["url"] for entry in before["exportFiles"]}==urls
        assert {entry["url"] for entry in before["downloads"].values()}==urls
        assert all(entry["sha256"] for entry in before["exportFiles"])
        assert "/original" not in str(before) and all(u not in before["experience"] for u in urls)
        stale_finish=stage(sample,recovered,1)
        replaced=install(sample,recovered,1)
        tables=("assets","asset_versions","sample_originals","sample_renditions")
        def persisted():
            return [db.execute("SELECT * FROM "+table+" ORDER BY 1").fetchall() for table in tables]
        winner=persisted()
        assert stale_finish()[0]==409
        assert persisted()==winner
        assert replaced["id"]==item["id"] and replaced["version"]==2 and replaced["url"]!=item["url"]
        after=published()
        assert after["module"]["levels"]==replaced["levels"] and after["module"]["values"]["sample"]==replaced["url"] and "src" not in after["module"]
        assert not urls.intersection(after["files"])
        destination=install(b,recovered)
        destination_sample=(b[0],b[1],destination["id"],b[3],b[4])
        assert get(destination_sample,b[4])[2]==source
        wrong_book=(b[0],a[1],a[2],a[3],a[4])
        assert get(wrong_book,a[4])[0]==404
        token_request=urllib.request.Request(f"http://{address}/api/user/tokens",data=b'{"name":"sample proof"}',
                                            headers={"Content-Type":"application/json","Authorization":"Bearer "+a[4]})
        with urllib.request.urlopen(token_request,timeout=3) as response:
            personal=json.load(response)["token"]
        assert get(a,personal)[0]==403
        deposit(b,body)
        assert get(a,b[4])[0]==404 and get(a,None)[0]==401
        db.execute("DELETE FROM user_roles WHERE user_id=?",(a[1],))
        db.commit()
        assert get(a,a[4])[0]==403 and get(destination_sample,b[4])[2]==recovered
        db.execute("INSERT INTO user_roles(user_id,role_id,granted_at) SELECT ?,id,CURRENT_TIMESTAMP FROM roles WHERE name='editor'",(a[1],))
        db.commit()
        assert get(a,a[4])[0]==200
        db.execute("DELETE FROM sessions WHERE user_id=?",(a[1],))
        db.commit()
        assert get(a,a[4])[0]==401 and get(destination_sample,b[4])[2]==recovered
        print("Private download, depositor isolation, role removal, session revocation and independent destination recovery passed.")
    finally:
        server.terminate()
        server.wait()
        db.close()


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as folder:
        run(folder)
