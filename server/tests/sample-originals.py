"""Focused HTTP proof for private sample bytes on two local editable revisions."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import struct
import sys
import secrets
import shutil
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


def flac_crc8(data):
    crc = 0
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = ((crc << 1) ^ 0x07) & 255 if crc & 128 else (crc << 1) & 255
    return crc


def flac_frame_starts(data):
    """Frame starts of a fixed-blocksize stream from ffmpeg: sync, then a header whose CRC-8 holds (test helper only)."""
    at = 4
    while True:
        last = data[at] & 128
        at += 4 + int.from_bytes(data[at + 1:at + 4], "big")
        if last:
            break
    starts = []
    first = data[at:at + 4]
    for i in range(at, len(data) - 6):
        if data[i] == 0xFF and data[i + 1] == 0xF8 and data[i + 3] == first[3] and (data[i + 2] & 15) == (first[2] & 15)                 and (data[i + 2] >> 4) in (first[2] >> 4, 6, 7):
            for size in range(5, 16):
                if i + size < len(data) and flac_crc8(data[i:i + size]) == data[i + size]:
                    starts.append(i)
                    break
    return starts


def flac_frames_before(data, offset):
    """Samples per channel before the frame at `offset` (fixed block size from STREAMINFO)"""
    block = int.from_bytes(data[8 + 2:8 + 4], "big")
    return flac_frame_starts(data[:offset]).__len__() * block if offset else 0


def run(folder, flac=False):
    database = Path(folder) / "private.sqlite"
    env = dict(os.environ, OSCT_LOG_PATH=str(Path(folder)/"error.log"), OSCT_CONTENT_STORE="local", OSCT_CONTENT_STORE_DIR=str(Path(folder)/"store"), OSCT_DB_SQLITE_PATH=str(database), OSCT_CONFIG_FILE=str(Path(folder) / "absent.php"))
    env["OSCT_SAMPLE_FFMPEG"] = shutil.which("ffmpeg") if "--server-encode" in sys.argv else ""
    subprocess.run(["php", "-r", BOOT + "Db::pdo();"], cwd=ROOT, env=env, check=True)
    db = sqlite3.connect(database)
    accounts = []
    for book in ("origin", "destination"):
        user, asset, revision = [str(uuid.uuid4()) for _ in range(3)]
        token = secrets.token_hex(32)
        db.execute("INSERT INTO users(id,email,created_at,confirmed_at,updated_at) VALUES(?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (user, book+"@example.test"))
        db.execute("INSERT INTO user_roles(user_id,role_id,granted_at) SELECT ?,id,CURRENT_TIMESTAMP FROM roles WHERE name='editor'", (user,))
        db.execute("INSERT INTO sessions(id,user_id,token_hash,created_at,last_used_at) VALUES(?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (str(uuid.uuid4()),user,hashlib.sha256(token.encode()).hexdigest()))
        db.execute("INSERT INTO experiences(id,title,experience_json,initial_scene,files_json,content_schema,created_at,updated_at) VALUES(?,?,'{}','scene','{}','7.0',0,0)", (book,book))
        db.execute("INSERT INTO assets(id,experience_id,name,kind,mime,size,sha256,path,url,created_at,updated_at) VALUES(?,?,'clip','audio','audio/mpeg',1,'x','clip.mp3','clip.mp3',0,0)", (asset,book))
        db.execute("INSERT INTO asset_versions(id,asset_id,version,path,url,size,sha256,mime,created_by,created_at) VALUES(?,?,1,'clip.mp3','clip.mp3',1,'x','audio/mpeg',?,0)", (revision,asset,user))
        accounts.append((book,user,asset,revision,token))
    db.commit()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        address = "127.0.0.1:"+str(sock.getsockname()[1])
    # Instrument only a disposable copy of Db. Nothing in the real API accepts a fault header.
    root = Path(folder) / "www"
    shutil.copytree(ROOT / "api", root / "api", ignore=shutil.ignore_patterns("config.local.php", "var", "content-store"))
    fault_db = root / "api/src/Db.php"
    code = (ROOT / "api/src/Db.php").read_text(encoding="utf8")
    needle = "            $result = $work();"
    assert code.count(needle) == 1
    code = code.replace(needle, needle + """
            $fault = $_SERVER['HTTP_TEST_COMMIT_FAULT'] ?? '';
            if ($fault === 'interrupt') exit;
    """)
    needle = "            else $pdo->commit();"
    code = code.replace(needle, needle + """
            if ($fault === 'lost-ack') { unset($_SERVER['HTTP_TEST_COMMIT_FAULT']); throw new RuntimeException('lost commit acknowledgement'); }
    """)
    fault_db.write_text(code, encoding="utf8")
    server = subprocess.Popen(["php","-S",address,"-t",".","api/index.php"],cwd=root,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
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
        alternate_wav = source[:44] + bytes(b ^ 31 for b in source[44:])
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
        def upload_request(method, path, token, data=None, fault=None):
            headers={"Authorization":"Bearer "+token}
            if fault: headers["Test-Commit-Fault"]=fault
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

        encoder_path=f"/editor/experiences/{a[0]}/sample-encoder"
        status,caps=upload_request("GET",encoder_path,a[4])
        assert status==200 and caps["available"]==bool(env["OSCT_SAMPLE_FFMPEG"]),(status,caps)
        pcm=bytes(44100*4)
        status,encoded_levels=upload_request("POST",encoder_path+"?rate=44100&channels=1",a[4],pcm)
        if caps["available"]:
            assert status==200,(status,encoded_levels)
            assert [r["level"] for r in encoded_levels["levels"]]==[64,128,192]
            for row in encoded_levels["levels"]:
                decoded=subprocess.check_output(["ffmpeg","-v","error","-f","mp3","-i","pipe:0",
                    "-f","s16le","pipe:1"],input=base64.b64decode(row["bytes"]))
                assert 44100 <= len(decoded)//2 <= 44100+2304
        else:
            assert status==503 and encoded_levels["error"]["code"]=="sample-encoder-unavailable"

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
            metadata={"filename":"bühne take." + ("flac" if flac else "wav"),"frames":2049*64,"rate":44100,"channels":2}
            metadata["parts"]={str(slot):{"size":len(data),"sha256":hashlib.sha256(data).hexdigest()}
                               for slot,data in {"original":original,**mp3}.items()}
            if expected:
                metadata.update(assetId=asset,expectedVersion=expected)
            status,attempt=upload_request("POST",root,token,metadata)
            assert status==201,(status,attempt)
            path=root+"/"+attempt["id"]
            assert upload_request("POST",path+"/finish",token)[0]==409
            status, body = upload_request("PUT",path+"/original",token,original)
            assert status==204,(metadata["filename"],status,body)
            other = encode(alternate_wav)
            assert other[64] != mp3[64]
            assert upload_request("PUT",path+"/64",token,other[64])[0]==409
            status, body = upload_request("PUT",path+"/original",token,original)
            assert status==204,(metadata["filename"],status,body)
            for level,data in mp3.items():
                assert upload_request("PUT",path+"/"+str(level),token,data)[0]==204
            return lambda fault=None: upload_request("POST",path+"/finish",token,fault=fault)

        def verify_pcm(original, filename, frames, expected, channels=2, rate=44100):
            root=f"/editor/experiences/{a[0]}/sample-imports"
            parts={str(n):{"size":1,"sha256":hashlib.sha256(b"x").hexdigest()} for n in (64,128,192)}
            parts["original"]={"size":len(original),"sha256":hashlib.sha256(original).hexdigest()}
            status,attempt=upload_request("POST",root,a[4],{"filename":filename,"frames":frames,"rate":rate,"channels":channels,"parts":parts})
            assert status==201
            path=root+"/"+attempt["id"]
            status,body=upload_request("PUT",path+"/original",a[4],original)
            assert status==expected,(filename,status,body)
            assert upload_request("DELETE",path,a[4])[0]==204

        def pcm_container(wav, bits, compression=None, floating=False):
            endian="<" if wav else ">"
            stride=2*bits//8
            pack=lambda fmt,*v:struct.pack(endian+fmt,*v)
            chunk=lambda tag,data:tag+pack("I",len(data))+data+(b"\0" if len(data)%2 else b"")
            if wav:
                fmt=pack("HHIIHH",3 if floating else 1,2,44100,44100*stride,stride,bits)
                content=b"WAVE"+chunk(b"fmt ",fmt)+chunk(b"data",bytes(stride))
            else:
                fmt=pack("HIH",2,1,bits)+bytes.fromhex("400eac44000000000000")
                if compression: fmt+=compression+b"\0\0"
                content=(b"AIFC" if compression else b"AIFF")+chunk(b"COMM",fmt)+chunk(b"SSND",bytes(8+stride))
            return (b"RIFF" if wav else b"FORM")+pack("I",len(content))+content

        for bits in (8,16,24,32):
            for wav,ext,comp in [(True,"wav",None),(False,"aiff",None),*[(False,"aifc",c) for c in (b"twos",b"sowt",b"NONE")]]:
                verify_pcm(pcm_container(wav,bits,comp),"sample."+ext,1,204)
        floatwav=pcm_container(True,32,floating=True)
        verify_pcm(floatwav,"float.wav",1,204)
        verify_pcm(floatwav[:-4]+struct.pack("<f",float("nan")),"nan.wav",1,400)
        invalid=bytearray(source)
        invalid[32]^=1
        verify_pcm(bytes(invalid),"unaligned.wav",2049*64,400)
        verify_pcm(pcm_container(False,16,b"ima4"),"compressed.aifc",1,400)
        invalid=bytearray(pcm_container(False,16))
        struct.pack_into(">I",invalid,invalid.index(b"SSND")+8,200)
        verify_pcm(bytes(invalid),"bad-offset.aiff",1,400)

        def install(account, original, expected=None):
            finish=stage(account,original,expected)
            status,res=finish()
            assert status==200,(status,res,(Path(folder)/"error.log").read_text()[-500:] if (Path(folder)/"error.log").exists() else "")
            assert finish()==(200,res)
            item=res["asset"]
            assert [x["level"] for x in item["levels"]]==[64,128,192] and item["url"]==item["levels"][1]["src"]
            return item

        if flac:
            for channels in (1, 2):
                for bits in (16, 24):
                    args = ["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-ac", str(channels),
                            "-c:a", "flac", "-sample_fmt", "s16" if bits == 16 else "s32",
                            "-f", "flac", "pipe:1"]
                    encoded = subprocess.check_output(args, input=source)
                    assert int.from_bytes(encoded[21:26], "big") & ((1 << 36) - 1) == 0
                    count = 2049 * 64
                    verify_pcm(encoded, "unknown.flac", count, 204, channels)
                    declared = bytearray(encoded)
                    declared[22:26] = count.to_bytes(4, "big")
                    verify_pcm(bytes(declared), "declared.flac", count, 204, channels)
            unsupported = bytearray(encoded)
            unsupported[20:22] = ((int.from_bytes(encoded[20:22], "big") & ~(31 << 4)) | (7 << 4)).to_bytes(2, "big")
            for damaged in (encoded[:42], bytes(unsupported)):
                verify_pcm(damaged, "invalid.flac", count, 400)
            # The strict admission check on the upload host (#437, FlacStrict) – an unknown total and no MD5 decide nothing:
            # a cut inside the last frame (even only its final CRC byte) is refused with the attempt counting the decoded prefix
            starts = flac_frame_starts(encoded)
            last = starts[-1]
            prefix = flac_frames_before(encoded, last)
            for cut in (encoded[:-1], encoded[:-2], encoded[:last + (len(encoded) - last) // 2]):
                assert int.from_bytes(cut[21:26], "big") & ((1 << 36) - 1) == 0 and cut[26:42] == bytes(16)
                verify_pcm(cut, "direct-partial.flac", prefix, 400)
                verify_pcm(cut, "direct-partial.flac", count, 400)
            verify_pcm(encoded + bytes(1), "trailing-zero.flac", count, 400)
            # A cut exactly after the preceding complete frame is a shorter valid stream: accepted with its actual count
            verify_pcm(encoded[:last], "frame-cut.flac", prefix, 204)
            verify_pcm(encoded[:last], "frame-cut.flac", count, 400)
            # A present STREAMINFO MD5 is checked against the decoded PCM
            with tempfile.TemporaryDirectory() as seekable:
                target = Path(seekable) / "md5.flac"
                subprocess.run(["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-c:a", "flac", "-sample_fmt", "s16", str(target)], input=source, check=True)
                with_md5 = target.read_bytes()
            assert with_md5[26:42] != bytes(16)
            verify_pcm(with_md5, "md5.flac", count, 204)
            wrong_md5 = bytearray(with_md5)
            wrong_md5[30] ^= 1
            verify_pcm(bytes(wrong_md5), "wrong-md5.flac", count, 400)
            false_total = bytearray(encoded)
            false_total[22:26] = (count+1).to_bytes(4, "big")
            verify_pcm(bytes(false_total), "false-total.flac", count, 400)
            assert db.execute('SELECT count(*) FROM sample_renditions').fetchone()[0] == 0
            source = encoded
        finish = stage(a, source)
        # Process exits after the three external writes but before SQLite commits.
        assert finish("interrupt") == (200, None)
        assert db.execute("SELECT count(*) FROM sample_renditions").fetchone()[0] == 0
        status, result = finish("lost-ack")
        assert status == 200 and finish() == (200, result)
        item = result["asset"]
        assert db.execute("SELECT count(*) FROM sample_renditions").fetchone()[0] == 3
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
        publish = BOOT + """
        $v = ContentVersion::assemble('origin', true);
        $id = PublishJob::start('origin','local',$argv[1],null,$v,[]);
        $job = PublishJob::state(Db::one('SELECT * FROM publish_jobs WHERE id=?',[$id]));
        for ($i=0; $job['status']==='running' && $i<100; $i++) {
            PublishJob::advance($job['id']);
            $job=PublishJob::state(Db::one('SELECT * FROM publish_jobs WHERE id=?',[$job['id']]));
        }
        echo json_encode($job);
        """
        edition = json.loads(subprocess.check_output(["php","-r",publish,a[1]],cwd=ROOT,env=env))
        assert edition["status"]=="done",edition
        pinned = db.execute("SELECT url,sha256 FROM sample_renditions").fetchall()
        graph["modules"]["clip"]["levels"][0]={"src":"/manual.mp3","level":64}
        db.execute("UPDATE experiences SET experience_json=? WHERE id=?", (json.dumps({"id":a[0],"title":"Proof","logic":{"rules":[],"sound":graph}}),a[0]))
        db.commit()
        scene = {"id":"s","logic":{"rules":[],"sound":graph}}
        placed = {"components":[{"type":"sound","module":"sampler","src":item["url"],"levels":graph["modules"]["clip"]["levels"]}]}
        db.execute("INSERT INTO scenes VALUES(?,?,?,?,?)",(a[0],"s",0,"S",json.dumps(scene)))
        db.execute("INSERT INTO targets(experience_id,id,entry_id,image_src,data_json) VALUES(?,?,?,?,?)",
                   (a[0],"t","e","",json.dumps(placed)))
        db.commit()
        stale_finish=stage(sample,recovered,1)
        replaced=install(sample,recovered,1)
        tables=("assets","asset_versions","sample_originals","sample_renditions")
        def persisted():
            return [db.execute("SELECT * FROM "+table+" ORDER BY 1").fetchall() for table in tables]
        winner=persisted()
        assert stale_finish()[0]==409
        assert persisted()==winner
        assert replaced["id"]==item["id"] and replaced["version"]==2 and replaced["url"]!=item["url"]
        scene_after=json.loads(db.execute("SELECT data_json FROM scenes WHERE id='s'").fetchone()[0])
        target_after=json.loads(db.execute("SELECT data_json FROM targets WHERE id='t'").fetchone()[0])
        want=[{"level":64,"src":"/manual.mp3"},*replaced["levels"][1:]]
        assert scene_after["logic"]["sound"]["modules"]["clip"]["levels"]==want
        assert target_after["components"][0]["levels"]==want
        assert target_after["components"][0]["src"]==replaced["url"]
        db.execute("DELETE FROM targets WHERE id='t'")
        db.execute("DELETE FROM scenes WHERE id='s'")
        db.commit()
        after=published()
        assert after["module"]["levels"]==[{"level":64,"src":"/manual.mp3"},*replaced["levels"][1:]] and after["module"]["values"]["sample"]==replaced["url"] and "src" not in after["module"]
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
        db.execute("UPDATE experiences SET experience_json='{}' WHERE id=?", (a[0],))
        db.commit()
        assert upload_request("DELETE",f"/editor/experiences/{a[0]}/assets/{item['id']}",a[4])[0]==204
        manifest_url=f"http://{address}/api/content/local/origin/{edition['build']}/files.json"
        with urllib.request.urlopen(manifest_url) as response:
            files=json.load(response)
        for url,digest in pinned:
            assert url in files
            with urllib.request.urlopen(urllib.parse.urljoin(f"http://{address}/",url)) as delivery:
                assert hashlib.sha256(delivery.read()).hexdigest()==digest
        db.execute("DELETE FROM sessions WHERE user_id=?",(a[1],))
        db.commit()
        assert get(a,a[4])[0]==401 and get(destination_sample,b[4])[2]==recovered
        if flac:
            regenerated = install(destination_sample, get(destination_sample,b[4])[2], 1)
            assert regenerated["version"] == 2 and regenerated["id"] == destination["id"]
            receipts = [json.loads(r[0]) for r in db.execute("SELECT receipt_json FROM sample_originals WHERE extension='flac'").fetchall()]
            assert receipts and all(r["validator"] == "osct-flac-strict/1" and len(r["sha256"]) == 64 and r["frames"] > 0 for r in receipts), receipts
            print("FLAC metadata checks, transfer and destination regeneration passed.")
        print("Private download, depositor isolation, role removal, session revocation and independent destination recovery passed.")
    finally:
        server.terminate()
        server.wait()
        db.close()


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as folder:
        run(folder, flac='--flac' in sys.argv)
