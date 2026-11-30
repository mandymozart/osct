"""HTTP and persistence acceptance for #421. Every instance uses a disposable copy of the API and SQLite."""
import concurrent.futures
import copy
import hashlib
import io
import wave
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
import unittest
import urllib.error
import urllib.request

spec = importlib.util.spec_from_file_location("factory_fixture", Path(__file__).with_name("factory-install.py"))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class ProtectionTest(fixture.FactoryFixture):
    def setUp(self):
        super().setUp()
        self.worker()
        shutil.copy(fixture.API / "index.php", self.root/"api/index.php")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        self.base = f"http://127.0.0.1:{port}/api/editor/experiences/"
        server = subprocess.Popen(["php","-S",f"127.0.0.1:{port}","-t",str(self.root),str(self.root/"api/index.php")],
                                  env={**os.environ,"OSCT_DB_SQLITE_PATH":str(self.path),"OSCT_SECRET":"disposable-factory-test-confirmation-signing-key","OSCT_LOG_PATH":str(self.root/"api-test.log"),"OSCT_CONTENT_STORE_DIR":str(self.root/"store")},
                                  stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        self.addCleanup(server.wait,5)
        self.addCleanup(server.terminate)
        for _ in range(80):
            try:
                with socket.create_connection(("127.0.0.1",port),.15): break
            except OSError: time.sleep(.05)

    def call(self, method, path, body=None, status=200, actor="alice", filename=None):
        headers={"Authorization":"Bearer test-session-factory-install-"+actor,"Content-Type":"application/json"}
        data=body if isinstance(body,bytes) else None if body is None else json.dumps(body,ensure_ascii=False).encode()
        if filename:
            data=body if isinstance(body,bytes) else body.encode()
            headers.update({"Content-Type":"application/octet-stream","X-File-Name":filename})
        req=urllib.request.Request((self.base.removesuffix("experiences/")+path[3:] if path.startswith("../") else self.base+path),data=data,headers=headers,method=method)
        try: reply=urllib.request.urlopen(req,timeout=5)
        except urllib.error.HTTPError as exc: reply=exc
        with reply:
            raw=reply.read()
            self.assertEqual(status,reply.status,(raw[:500],(self.root/"api-test.log").read_text()[-500:] if (self.root/"api-test.log").exists() else ""))
            return json.loads(raw) if raw else None

    def record(self, id):
        return json.loads(self.db.execute("SELECT sound_record_json FROM plugins WHERE experience_id='one' AND id=?",(id,)).fetchone()[0])

    def test_install_route_installs_and_updates_the_bundle(self):
        # #478: the editor API installs or updates the server's factory bundle for an experience
        self.manifest.write_bytes(self.product_manifest)
        version = json.loads(self.product_manifest)["version"]
        status = self.call("GET", "two/factory/osct/install")
        self.assertIsNone(status["installed"])
        self.assertEqual(status["package"]["version"], version)
        self.assertEqual(self.call("POST", "two/factory/osct/install", {})["installed"]["version"], version)
        self.assertEqual(self.call("POST", "two/factory/osct/install", {})["installed"]["version"], version)
        self.call("POST", "one/factory/osct/install", {}, status=409)
        self.call("POST", "one/factory/osct/install", {"update": "yes"}, status=400)
        stale = {**status["package"], "sha256": "0" * 64}
        self.call("POST", "one/factory/osct/install", {"update": True, "expected": stale}, status=409)
        reply = self.call("POST", "one/factory/osct/install", {"update": True, "expected": status["package"]})
        self.assertEqual(reply["installed"]["version"], version)
        self.assertIn("spatial", {row[0] for row in self.db.execute("SELECT item_id FROM factory_originals WHERE experience_id='one'")})
        self.call("POST", "ghost/factory/osct/install", {}, status=404)

    def test_expanded_documents_and_editable_fx_clone(self):
        self.manifest.write_bytes(self.product_manifest)
        self.worker(update=True)
        base = "one/factory/osct/documents"
        docs = self.call("GET", base)["documents"]
        self.assertEqual(len(docs), 9)
        self.assertEqual(self.call("GET", "two/factory/osct/documents")["documents"], [])
        instrument = self.call("GET", base + "/sama-instrument?version=1")
        self.assertEqual(instrument["ref"], {"kind": "factory", "bundle": "osct", "item": "sama-instrument"})
        self.assertEqual(instrument["definition"]["output"], "out")
        chime = self.call("GET", base + "/sama-chime?version=1")
        self.assertEqual(chime["target"], instrument["ref"])
        self.assertEqual(chime["definition"]["values"]["synth"], 3)
        self.call("GET", base + "/sama-chime?version=2", status=404)
        self.call("POST", base + "/sama-instrument/clone", {"version": 2}, status=409)
        clone_a = self.call("POST", base + "/sama-instrument/clone", {"version": 1}, status=201)["asset"]
        clone_b = self.call("POST", base + "/sama-instrument/clone", {"version": 1}, status=201)["asset"]
        self.assertNotEqual(clone_a["id"], clone_b["id"])
        project = self.call("GET", "one/assets/" + clone_a["id"] + "/instrument")
        self.assertEqual(project["definition"]["name"], instrument["definition"]["name"] + " copy")
        self.assertEqual(project["definition"]["graph"], instrument["definition"]["graph"])

        listed = self.call("GET", "one/plugins")["plugins"]
        original = next(item for item in listed if item["id"] == "sama-delay")
        self.assertEqual(original["factory"]["type"], "samaDelay")
        path = "one/plugins/sama-delay"
        old = self.call("GET", path)["plugin"]["files"][0]["text"]
        self.call("DELETE", path + "?force=1", status=409)
        clone = self.call("POST", path + "/clone", status=201)
        self.assertEqual(clone["lineage"]["projectType"], "samaDelayCopy1")
        copied_path = "one/plugins/" + clone["id"]
        copied = self.call("GET", copied_path)["plugin"]["files"][0]["text"]
        self.assertEqual(copied, old.replace('registerSoundModule("samaDelay"', 'registerSoundModule("samaDelayCopy1"'))
        self.call("PUT", copied_path, {"source": copied + "\n// local edit"})
        self.assertEqual(self.call("GET", path)["plugin"]["files"][0]["text"], old)

    def test_repeat_install_backfills_only_verified_manifest_bytes(self):
        raw=self.manifest.read_bytes()
        self.db.execute("UPDATE factory_versions SET manifest_json=NULL")
        self.db.commit()
        self.worker()
        self.assertEqual(self.db.execute("SELECT manifest_json FROM factory_versions").fetchone()[0].encode(), raw)
        self.db.execute("UPDATE factory_versions SET manifest_json=NULL")
        self.db.commit()
        archive=self.src/"factory-history"/(hashlib.sha256(raw).hexdigest()+".json")
        archive.write_bytes(raw+b" ")
        self.change_manifest(version="1.1.0")
        before=self.snapshot()
        self.worker(update=True,expected=9)
        self.assertEqual(before,self.snapshot())

    def test_pending_project_prevents_clone(self):
        for types in (None,{"previous":{"description":"Previous","interface":{}}}):
            self.project_source("project","// pending",types)
            self.db.execute("UPDATE plugins SET source=? WHERE id='project'",("api.registerSoundModule('voiceSidechainCopy1',spec,factory);",))
            self.db.commit()
            before=self.snapshot()
            self.call("POST","one/plugins/voice-sidechain/clone",status=409)
            self.assertEqual(self.snapshot(),before)
            self.db.execute("DELETE FROM plugins WHERE id='project'")
            self.db.commit()

    def test_protected_writes_and_canonical_run(self):
        snapshot=self.snapshot()
        for method, path, body, filename in [
            ("PUT","sampler",{"source":"edit","factory":False,"origin":None},None),
            ("PUT","sampler",{"files":[{"name":"index.ts","text":"x"},{"name":"other.ts","text":"x"}]},None),
            ("PUT","sampler/file","edit","sampler.ts"),("POST","?id=sampler","edit","other.ts"),
            ("POST","","edit","sampler.ts"),("DELETE","sampler",None,None),("DELETE","sampler?force=1",None,None),
        ]:
            path="one/plugins"+("/"+path if path and not path.startswith("?") else path)
            self.call(method,path,body,409,filename=filename)
            self.assertEqual(snapshot,self.snapshot())
        original=self.record("sampler")
        self.assertEqual(self.call("PUT","one/plugins/sampler/registration",original)["usages"],0)
        self.db.execute("UPDATE experiences SET experience_json=? WHERE id='one'", ('{"logic":{"sound":{"modules":[{"module":"sampler"}]}}}',))
        self.db.commit()
        used=self.snapshot()
        self.assertEqual(self.call("PUT","one/plugins/sampler/registration",original)["usages"],1)
        self.assertEqual(used,self.snapshot())
        self.db.execute("UPDATE experiences SET experience_json='{}' WHERE id='one'")
        self.db.commit()
        for patch in ({"codeHash":"a"*64},{"soundModules":{}},{"soundModules":{"sampler":{"interface":{}}}},{"sourceRevision":"b"*64}):
            self.call("PUT","one/plugins/sampler/registration",{**original,**patch},409)
        self.assertEqual(snapshot,self.snapshot())
        creation=self.db.execute("SELECT id FROM changes WHERE ref='sampler'").fetchone()[0]
        self.call("POST",f"one/changes/{creation}/revert",{"apply":True},409)
        self.assertEqual(snapshot,self.snapshot())
        self.call("PUT","one/plugins/project",{"source":"// project"})
        project=self.db.execute("SELECT id FROM changes WHERE ref='project'").fetchone()[0]
        anchor=self.db.execute("SELECT id FROM changes WHERE ref='lfo'").fetchone()[0]
        self.db.execute("UPDATE changes SET created_at=1 WHERE experience_id='one'")
        self.db.execute("UPDATE changes SET created_at=2 WHERE id=?",(creation,))
        self.db.execute("UPDATE changes SET created_at=3 WHERE id=?",(project,))
        self.db.commit()
        grouped=self.snapshot()
        for route,options in (("revert",{"ids":[project,creation]}),("revert-to",{"after":anchor})):
            self.call("POST","one/changes/"+route,{**options,"apply":True},409)
            self.assertEqual(grouped,self.snapshot())
        self.db.execute("UPDATE plugins SET sound_record_json=NULL WHERE id='sampler'")
        self.db.commit()
        damaged=self.snapshot()
        self.call("PUT","one/plugins/sampler/registration",original,409)
        self.assertEqual(damaged,self.snapshot())

    def test_asset_relink_and_update_race(self):
        def wave_bytes(value):
            out=io.BytesIO()
            with wave.open(out,"wb") as wav:
                wav.setparams((1,1,8000,0,"NONE","not compressed"))
                wav.writeframes(bytes([value])*128)
            return out.getvalue()
        asset=self.call("POST","one/assets",wave_bytes(64),201,filename="sample.wav")["asset"]
        url=asset["url"]
        self.project_source("project",f"// {url}",{"myProject":{"interface":{}}})
        manifest=json.loads(self.manifest.read_bytes())
        manifest["version"]="1.1.0"
        item=manifest["plugins"][0]
        entry=self.manifest.parent/item["entry"]
        entry.write_bytes((f"// {url}\nexport function register(api) {{ api.registerSoundModule(\"lfo\","+
                           json.dumps(item["spec"])+", () => ({})); }\n").encode())
        item["sourceSha256"]=item["codeSha256"]=hashlib.sha256(entry.read_bytes()).hexdigest()
        self.manifest.write_text(json.dumps(manifest),encoding="utf8")
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            tasks=[pool.submit(self.worker,actor="bob",update=True),
                   pool.submit(self.call,"PUT","one/plugins/lfo",{"source":"edit"},409),
                   pool.submit(self.call,"DELETE","one/plugins/lfo?force=1",None,409)]
            for task in tasks: task.result()
        self.assertEqual(self.call("GET","one/plugins/lfo")["plugin"]["files"][0]["text"],entry.read_text())
        def state():
            blobs={str(p.relative_to(self.root/"store")):p.read_bytes() for p in (self.root/"store").rglob("*") if p.is_file()}
            return self.snapshot(), self.rows("assets"), self.rows("asset_versions"), blobs
        before=state()
        failure=self.call("PUT",f"one/assets/{asset['id']}/file",wave_bytes(96),409,filename="sample.wav")
        self.assertEqual((failure["error"]["plugin"],failure["error"]["path"]),("lfo","index.ts"))
        self.assertEqual(state(),before)
        manifest["version"]="1.2.0"
        entry.write_bytes(entry.read_bytes().replace(url.encode(),b"no reference"))
        item["sourceSha256"]=item["codeSha256"]=hashlib.sha256(entry.read_bytes()).hexdigest()
        self.manifest.write_text(json.dumps(manifest),encoding="utf8")
        self.worker(update=True)
        replaced=self.call("PUT",f"one/assets/{asset['id']}/file",wave_bytes(96),filename="sample.wav")
        self.assertIn(replaced["asset"]["url"],self.call("GET","one/plugins/project")["plugin"]["files"][0]["text"])

    def test_editable_export_import_and_history(self):
        self.worker("two")
        clone=self.call("POST","one/plugins/voice-sidechain/clone",status=201)
        pid=clone["id"]
        source=self.call("GET",f"one/plugins/{pid}")["plugin"]["files"][0]["text"]
        files=[{"name":"index.ts","text":source+"\r\n// edited locally\r\n"},{"name":"extra.ts","text":"// retained\r\n"}]
        self.call("PUT",f"one/plugins/{pid}",{"files":files})
        self.call("PUT",f"one/plugins/{pid}",{"files":[{"name":"index.ts","text":"// different"}]})
        change=self.db.execute("SELECT id FROM changes WHERE experience_id='one' AND ref=? ORDER BY rowid DESC LIMIT 1",(pid,)).fetchone()[0]
        self.call("POST",f"one/changes/{change}/revert",{"apply":True},actor="bob")
        restored=self.call("GET",f"one/plugins/{pid}")["plugin"]
        self.assertEqual((restored["files"],restored["lineage"],restored["updatedBy"]),(files,clone["lineage"],"bob@example.test"))
        # A minimal two-provider graph using the same module addresses through the round trip.
        modules={"voice":{"module":"voiceSidechain"},"alternate":{"module":clone["lineage"]["projectType"]}}
        scene={"id":"stage","label":"Stage","surfaces":[{"id":"wall","widthMm":460,"heightMm":320,"place":dict.fromkeys(["x","y","z","rx","ry","rz"],0)}],"logic":{"rules":[],"sound":{"modules":modules,"links":[]}}}
        for book in ("one","two"):
            self.db.execute("UPDATE experiences SET title=?,experience_json=?,initial_scene='stage',content_schema=? WHERE id=?",(book,json.dumps({"id":book,"title":book}),fixture.CONTENT_SCHEMA,book))
            self.db.execute("INSERT INTO scenes(experience_id,id,position,label,data_json) VALUES(?,'stage',0,'Stage',?)",(book,json.dumps(scene)))
        self.db.commit()
        old=self.manifest.read_bytes()
        self.db.execute("UPDATE factory_versions SET manifest_json=NULL")
        self.db.commit()
        self.change_manifest(version="1.1.0")
        self.worker("two",update=True)
        self.assertEqual(self.db.execute("SELECT manifest_json FROM factory_versions WHERE digest=?",(hashlib.sha256(old).hexdigest(),)).fetchone()[0].encode(),old)
        self.assertEqual(len(self.call("GET","one/plugins")["plugins"]),4)
        body=self.call("GET","one/export/file")
        body["rename"]=True
        def confirmed(payload):
            confirm=self.call("POST","two/import",payload,409)["error"]
            self.assertEqual(confirm["code"],"confirm-import")
            self.call("POST","two/import",{**payload,"confirm":confirm["confirmation"]["id"]},actor="alice")
        self.call("POST","../import/preview",{**body,"into":"two"})
        confirmed(body)
        confirmed(body)
        target=self.call("GET",f"two/plugins/{pid}")["plugin"]
        self.assertEqual((target["files"],target["lineage"],target["updatedBy"]),(files,clone["lineage"],"alice@example.test"))
        self.assertFalse(target["hasSoundRecord"])
        self.assertNotIn("factoryCodeHash",next(p for p in self.call("GET","two/plugins")["plugins"] if p["id"]==pid))
        again=self.call("GET","two/export/file")
        self.assertEqual(again["configuration"]["scenes"][0]["logic"]["sound"]["modules"],modules)
        self.assertEqual(next(p for p in again["sources"] if p["id"]==pid)["lineage"],clone["lineage"])
        stale=copy.deepcopy(body)
        next(item for item in stale["sources"] if item["id"]=="sampler")["files"][0]["text"]+="// changed"
        before=self.snapshot()
        for route,payload in (("../import/preview",{**stale,"into":"two"}),("two/import",stale)):
            self.assertEqual(self.call("POST",route,payload,409)["error"]["code"],"factory-original")
            self.assertEqual(self.snapshot(),before)
        if os.getenv("OSCT_FACTORY_BROWSER"):
            self.cold_publish(pid)
        for item in body["sources"]:
            if item["id"]==pid: item["lineage"]["sourceSha256"]="f"*64
        before=self.snapshot()
        self.call("POST","two/import",body,409)
        self.assertEqual(before,self.snapshot())

    def cold_publish(self, project):
        origin=self.base.split("/api/")[0]
        script=fixture.API.parents[1]/"scripts/test/factory-reader-proof.mjs"
        proof=self.root/"reader.json"
        proof.write_text(json.dumps(dict(origin=origin,plugins=[])),encoding="utf8")
        for answer in ("skip","run"):
            subprocess.run(["node",str(script),answer,str(proof)],check=True,timeout=75)
        plugins=[]
        for id in ("voice-sidechain",project):
            saved=self.call("GET",f"two/plugins/{id}")["plugin"]
            if id==project:
                text=saved["files"][0]["text"].replace("live.values.out +=", "live.values.out = .375; return; live.values.out +=")
                saved=self.call("PUT",f"two/plugins/{id}",{"source":text},actor="bob")["plugin"]
            plugins.append({"id":id,"files":saved["files"],"api":"4.4","registrationRevision":saved["sourceRevision"]})
        proof=self.root/"reader.json"
        proof.write_text(json.dumps(dict(origin=origin,plugins=plugins)),encoding="utf8")
        script=fixture.API.parents[1]/"scripts/test/factory-reader-proof.mjs"
        subprocess.run(["node",str(script),"compile",str(proof)],check=True,timeout=45)
        plugins=json.loads(proof.read_bytes())["plugins"]
        for p in plugins:
            p.pop("files")
            self.call("PUT",f"two/plugins/{p['id']}/registration",dict(sourceRevision=p["registrationRevision"],
                      codeHash=hashlib.sha256(p["code"].encode()).hexdigest(),soundModules=p["registered"]["soundModules"]),actor="bob")
        self.call("POST","two/publish",{"env":"local","plugins":plugins})
        sidecars=list((self.root/"store").rglob("factory-lineage.json"))
        self.assertEqual(len(sidecars),1)
        self.assertEqual(json.loads(sidecars[0].read_bytes()),self.call("GET",f"two/plugins/{project}")["plugin"]["lineage"])
        subprocess.run(["node",str(script),"read",str(proof)],check=True,timeout=75)

    def test_clones_are_editable_and_receipts_are_independent(self):
        registrations=[]
        for id in ("lfo","sampler","voice-sidechain","lfo"):
            clone=self.call("POST",f"one/plugins/{id}/clone",status=201,actor="bob")
            lineage=clone["lineage"]
            project=clone["id"]
            content=self.call("GET",f"one/plugins/{project}")["plugin"]
            self.assertEqual(content["lineage"],lineage)
            self.assertEqual(content["updatedBy"],"bob@example.test")
            self.assertFalse(content["hasSoundRecord"])
            self.assertEqual(content["origin"],None)
            original=self.call("GET",f"one/plugins/{id}")["plugin"]
            original_src=original["files"][0]["text"]
            source=content["files"][0]["text"]
            self.assertEqual(hashlib.sha256(original_src.encode()).hexdigest(),lineage["sourceSha256"])
            self.assertEqual(source,original_src.replace('api.registerSoundModule("'+lineage["originalType"]+'"','api.registerSoundModule("'+lineage["projectType"]+'"',1))
            hashes={}
            if os.getenv("OSCT_FACTORY_COMPILERS") and project.endswith("-1"):
                item=next(i for i in json.loads(self.manifest.read_bytes())["plugins"] if i["id"]==id)
                input_file=self.root/"clone.json"
                input_file.write_text(json.dumps(dict(id=project,source=source,item=item,type=lineage["projectType"],original=original_src)),encoding="utf8")
                run=subprocess.run(["node",str(fixture.API.parents[1]/"scripts/test/factory-compiler-proof.mjs"),str(input_file)],capture_output=True,text=True,timeout=45)
                self.assertEqual(run.returncode,0,run.stderr[-2500:])
                hashes=json.loads(run.stdout.strip().splitlines()[-1])
                print(id,hashes,flush=True)
            root_record=self.record(id)
            record={"sourceRevision":content["sourceRevision"],"codeHash":hashlib.sha256(source.encode()).hexdigest(),
                    "soundModules":{lineage["projectType"]:next(iter(root_record["soundModules"].values()))}}
            self.call("PUT",f"one/plugins/{project}/registration",record,actor="bob")
            for digest in hashes.values():
                record["codeHash"]=digest
                self.call("PUT",f"one/plugins/{project}/registration",record,actor="bob")
                self.assertEqual(self.record(project)["codeHash"],digest)
            before=self.snapshot()
            self.call("PUT",f"one/plugins/{project}/registration",{**record,"soundModules":{**record["soundModules"],**root_record["soundModules"]}},409)
            self.assertEqual(before,self.snapshot())
            registrations.append((id,project,record,root_record))
        for id,project,record,root_record in registrations:
            changed=self.call("PUT",f"one/plugins/{project}",{"source":"// removed","origin":None})["plugin"]
            self.call("PUT",f"one/plugins/{project}/registration",{**record,"sourceRevision":changed["sourceRevision"],"soundModules":{}})
            # A run that registers no sound retires the record's types: a verified-empty record (#387), not none
            self.assertEqual(self.record(project)["soundModules"],{})
            self.assertEqual(root_record,self.record(id))
        self.assertEqual(self.db.execute("SELECT count(*) FROM plugins WHERE factory_lineage_json IS NOT NULL").fetchone()[0],4)
        self.call("DELETE",f"one/plugins/{project}?force=1",status=204)
        removed=self.db.execute("SELECT id FROM changes WHERE experience_id='one' AND ref=? ORDER BY rowid DESC LIMIT 1",(project,)).fetchone()[0]
        provider={"id":"imported","src":"/assets/content/plugins/imported/plugin.js","registered":{"soundModules":{lineage["projectType"]:{"description":"Imported","interface":{}}}}}
        self.db.execute("UPDATE experiences SET plugins_json=? WHERE id='one'",(json.dumps([provider]),))
        self.db.commit()
        anchor=self.db.execute("SELECT id FROM changes WHERE ref='sampler' LIMIT 1").fetchone()[0]
        self.db.execute("UPDATE changes SET created_at=1 WHERE experience_id='one'")
        self.db.execute("UPDATE changes SET created_at=2 WHERE id=?",(removed,))
        self.db.commit()
        before=self.snapshot()
        self.call("POST","one/changes/revert-to",{"after":anchor,"apply":True},409)
        self.assertEqual(before,self.snapshot())
        self.call("POST",f"one/changes/{removed}/revert",{"apply":True},409)
        self.assertEqual(before,self.snapshot())
        self.db.execute("UPDATE experiences SET plugins_json='[]' WHERE id='one'")
        self.db.commit()
        self.call("POST",f"one/changes/{removed}/revert",{"apply":True})
        self.assertEqual(self.call("GET",f"one/plugins/{project}")["plugin"]["lineage"],lineage)

    def content(self, path):
        url=self.base.split("/api/")[0]+"/api/content/"+path
        try:
            with urllib.request.urlopen(url,timeout=5) as reply: return reply.status,reply.read()
        except urllib.error.HTTPError as exc: return exc.status,exc.read()

    def factory_scene(self, revision=1, rule_item="sama-chime"):
        """The sama instrument placed once at `root`, with the Chime preset selected and recalled by a rule (#459 with #432)."""
        instrument=self.call("GET","one/factory/osct/documents/sama-instrument?version=1")
        definition=instrument["definition"]
        sound=copy.deepcopy(definition["graph"])
        pin=lambda item:{"ref":{"kind":"factory","bundle":"osct","item":item},"version":1}
        chime=self.call("GET","one/factory/osct/documents/sama-chime?version=1")
        sound["compounds"]["root"]["instrument"]={"id":"factory:osct:sama-instrument","ref":instrument["ref"],"revision":revision,
            "sha256":instrument["sha256"],"name":definition["name"],"output":definition["output"],
            "controls":{key:{"label":c["label"],"default":c["spec"]["default"]} for key,c in definition["controls"].items()},
            "preset":pin("sama-chime")}
        sound["presets"]=[{**pin("sama-chime"),"definition":chime["definition"]}]
        return {"rules":[{"on":"switchPreset","do":{"@preset":{"at":"root","preset":pin(rule_item)}}}],"sound":sound}

    def test_factory_pins_publish_frozen_and_missing_refused(self):
        self.manifest.write_bytes(self.product_manifest)
        self.worker(update=True)
        scene={"id":"stage","label":"Stage","surfaces":[{"id":"wall","widthMm":460,"heightMm":320,"place":dict.fromkeys(["x","y","z","rx","ry","rz"],0)}],"logic":{"rules":[]}}
        self.db.execute("UPDATE experiences SET title='one',experience_json=?,initial_scene='stage',content_schema=? WHERE id='one'",(json.dumps({"id":"one","title":"one"}),fixture.CONTENT_SCHEMA))
        self.db.execute("INSERT INTO scenes(experience_id,id,position,label,data_json) VALUES('one','stage',0,'Stage',?)",(json.dumps(scene),))
        self.db.commit()
        # A missing factory item is refused with its referring path, before anything is staged. Saving already refuses an
        # unknown rule preset, so that draft is written underneath the API (an install that lost the item).
        self.assertEqual(self.call("PUT","one/scenes/stage",{"logic":self.factory_scene(rule_item="sama-gone")},status=400)["error"]["code"],"invalid-preset")
        for logic,path in ((self.factory_scene(revision=2),"scenes.0.logic.sound.compounds.root.instrument"),
                           (self.factory_scene(rule_item="sama-gone"),"scenes.0.logic.rules[0].do.@preset")):
            self.db.execute("UPDATE scenes SET data_json=? WHERE experience_id='one' AND id='stage'",(json.dumps({**scene,"logic":logic}),))
            self.db.execute("UPDATE experiences SET closure_revision=closure_revision+1 WHERE id='one'")
            self.db.commit()
            refused=self.call("GET","one/publish/prepare",status=409)["error"]
            self.assertEqual((refused["code"],refused["path"]),("invalid-library-closure",path),refused)
        self.assertEqual(self.rows("experience_versions"),[])
        self.call("PUT","one/scenes/stage",{"logic":self.factory_scene()})
        prepared=self.call("GET","one/publish/prepare")
        documents={(d["kind"],d["ref"]["item"]):sorted(d["paths"]) for d in prepared["closure"]["documents"]}
        self.assertEqual(documents,{("instrument","sama-instrument"):["scenes.0.logic.sound.compounds.root.instrument"],
            ("preset","sama-chime"):["scenes.0.logic.rules[0].do.@preset","scenes.0.logic.sound.compounds.root.instrument.preset"]})
        owners={p["owner"]["item"] for p in prepared["closure"]["providers"].values()}
        self.assertEqual(owners,{"sama-voice","sama-drive","sama-filter","sama-delay","sama-reverb","sama-lfo"})
        self.assertTrue(all(p["owner"]["kind"]=="factory" for p in prepared["closure"]["providers"].values()))
        # The editor's compiler (Node, the same transpilePlugin) builds the receipt's executables; digests match the factory receipts
        plugins=[]
        for source in prepared["sources"]:
            saved=self.call("GET",f"one/plugins/{source['id']}")["plugin"]
            plugins.append({"id":source["id"],"files":saved["files"],"api":"4.4","registrationRevision":saved["sourceRevision"]})
        proof=self.root/"compile.json"
        proof.write_text(json.dumps(dict(origin=self.base,plugins=plugins)),encoding="utf8")
        run=subprocess.run(["node",str(fixture.API.parents[1]/"scripts/test/factory-reader-proof.mjs"),"compile",str(proof)],capture_output=True,text=True,timeout=120)
        self.assertEqual(run.returncode,0,run.stderr[-2500:])
        plugins=json.loads(proof.read_bytes())["plugins"]
        for p in plugins: p.pop("files")
        published=self.call("POST","one/publish",{"env":"local","plugins":plugins,"receipt":prepared["receipt"]})
        status,raw=self.content(f"local/one/{published['build']}/game.config.json")
        self.assertEqual(status,200,raw[:300])
        config=json.loads(raw)
        binding=config["scenes"][0]["logic"]["sound"]["compounds"]["root"]["instrument"]
        # #472: a placement saved without trigger targets gets the pinned definition's, in placement addresses
        self.assertEqual(binding["triggerTargets"],{"trigger":[{"at":"filter","item":"trigger"},{"at":"lfo","item":"trigger"}]})
        chime=self.call("GET","one/factory/osct/documents/sama-chime?version=1")
        self.assertEqual((binding["ref"],binding["sha256"]),({"kind":"factory","bundle":"osct","item":"sama-instrument"},
                         self.call("GET","one/factory/osct/documents/sama-instrument")["sha256"]))
        self.assertEqual(config["experience"]["logic"]["sound"]["presets"],
                         [{"ref":{"kind":"factory","bundle":"osct","item":"sama-chime"},"version":1,"definition":chime["definition"]}])
        self.assertNotIn("presets",config["scenes"][0]["logic"]["sound"])
        voice=config["scenes"][0]["logic"]["sound"]["modules"]["voice"]
        self.assertEqual(voice["providerRef"],{"kind":"factory","bundle":"osct","item":"sama-voice"})
        # Reverse references: an update that retires the published, placed preset is refused, and its users are named
        before=self.snapshot()
        manifest=json.loads(self.product_manifest)
        self.change_manifest(version="9.9.0",presets=[p for p in manifest["presets"] if p["id"]!="sama-chime"])
        self.worker(update=True,expected=9)
        self.assertEqual(self.snapshot(),before)
        uses=self.references("sama-chime")
        self.assertIn("scene/stage",uses)
        self.assertTrue(any(u.startswith("edition/local/") for u in uses),uses)
        # The frozen edition stays served as published
        self.assertEqual(self.content(f"local/one/{published['build']}/game.config.json")[1],raw)

    def compiled(self, book, ids):
        """The saved sources as the editor's Publish compiles them (Node, the same transpilePlugin), with the stage's specs."""
        plugins=[]
        for id in ids:
            saved=self.call("GET",f"{book}/plugins/{id}")["plugin"]
            plugins.append({"id":id,"files":saved["files"],"api":"4.4","registrationRevision":saved["sourceRevision"]})
        proof=self.root/f"compile-{book}.json"
        proof.write_text(json.dumps(dict(origin=self.base,plugins=plugins)),encoding="utf8")
        run=subprocess.run(["node",str(fixture.API.parents[1]/"scripts/test/factory-reader-proof.mjs"),"compile",str(proof)],capture_output=True,text=True,timeout=120)
        self.assertEqual(run.returncode,0,run.stderr[-2500:])
        plugins=json.loads(proof.read_bytes())["plugins"]
        for p in plugins: p.pop("files")
        return plugins

    def reader_guard(self, book, build):
        """The published game.config.json through the reader's strict guard and its load (#459)."""
        status,raw=self.content(f"local/{book}/{build}/game.config.json")
        self.assertEqual(status,200,raw[:300])
        config=self.root/f"published-{book}.json"
        config.write_bytes(raw)
        proof=self.root/f"guard-{book}.json"
        proof.write_text(json.dumps(dict(origin=self.base,plugins=[],config=str(config))),encoding="utf8")
        run=subprocess.run(["node",str(fixture.API.parents[1]/"scripts/test/factory-reader-proof.mjs"),"guard",str(proof)],capture_output=True,text=True,timeout=120)
        self.assertEqual(run.returncode,0,(run.stdout+run.stderr)[-2500:])
        return json.loads(raw)

    def test_builtin_typed_originals_never_executable_providers(self):
        """#459 review finding 1: the factory's lfo and sampler originals only name the built-ins. Factory install → the
        Publish dialog's prepare and compiled body (unmanaged, and managed with a built-in sampler in the graph) → the
        published configuration passes the reader's guard."""
        self.manifest.write_bytes(self.product_manifest)
        scene=lambda logic:{"id":"stage","label":"Stage","surfaces":[{"id":"wall","widthMm":460,"heightMm":320,"place":dict.fromkeys(["x","y","z","rx","ry","rz"],0)}],"logic":logic}
        for book in ("one","two"):
            self.db.execute("UPDATE experiences SET title=?,experience_json=?,initial_scene='stage',content_schema=? WHERE id=?",(book,json.dumps({"id":book,"title":book}),fixture.CONTENT_SCHEMA,book))
            self.db.execute("INSERT INTO scenes(experience_id,id,position,label,data_json) VALUES(?,'stage',0,'Stage',?)",(book,json.dumps(scene({"rules":[]}))))
        self.db.commit()
        # Book two: a visual-only project plugin, run once (a verified-empty record, #387), then the factory installed
        visual="export const register = api => api.registerComponent('glow', {description: 'Glows.', params: {}}, () => ({}));"
        saved=self.call("PUT","two/plugins/glow",{"source":visual})["plugin"]
        self.call("PUT","two/plugins/glow/registration",{"sourceRevision":saved["sourceRevision"],"codeHash":hashlib.sha256(visual.encode()).hexdigest(),"soundModules":{}})
        self.worker("two")
        builtin={"rules":[],"sound":{"modules":{"bell":{"module":"sampler","values":{"volume":.5}},"wobble":{"module":"lfo"}},"links":[]}}
        self.call("PUT","two/scenes/stage",{"logic":builtin})
        prepared=self.call("GET","two/publish/prepare")
        self.assertFalse(prepared["closure"]["managed"])
        ids=[s["id"] for s in prepared["sources"]]
        self.assertNotIn("lfo",ids)
        self.assertNotIn("sampler",ids)
        self.assertIn("glow",ids)
        listed={p["id"]:p for p in self.call("GET","two/plugins")["plugins"]}
        self.assertEqual((listed["glow"]["hasSoundRecord"],listed["glow"]["soundRecordCurrent"]),(False,True))
        plugins=self.compiled("two",[i for i in ids if i!="glow"])
        plugins.append({"id":"glow","api":"4.4","code":visual,"registered":{"components":{"glow":{"description":"Glows.","params":{}}}}})
        # An older editor's body still names the two originals, unregistered (what the review's dialog sent): left out
        for id in ("lfo","sampler"):
            code=self.call("GET",f"two/plugins/{id}")["plugin"]["files"][0]["text"]
            plugins.append({"id":id,"api":"4.4","code":code})
        published=self.call("POST","two/publish",{"env":"local","plugins":plugins,"receipt":prepared["receipt"]})
        config=self.reader_guard("two",published["build"])
        carried=sorted(p["id"] for p in config["plugins"])
        self.assertNotIn("lfo",carried)
        self.assertNotIn("sampler",carried)
        self.assertIn("glow",carried)
        self.assertEqual(config["scenes"][0]["logic"]["sound"]["modules"]["bell"]["module"],"sampler")
        # Book one (1.0.0 installed by setUp, updated): the factory Sama placed beside a built-in sampler – managed
        self.worker(update=True)
        logic=self.factory_scene()
        logic["sound"]["modules"]["bell"]={"module":"sampler","values":{"volume":.5}}
        self.call("PUT","one/scenes/stage",{"logic":logic})
        prepared=self.call("GET","one/publish/prepare")
        self.assertTrue(prepared["closure"]["managed"])
        owners={p["owner"]["item"] for p in prepared["closure"]["providers"].values()}
        self.assertEqual(owners,{"sama-voice","sama-drive","sama-filter","sama-delay","sama-reverb","sama-lfo"})
        ids=[s["id"] for s in prepared["sources"]]
        self.assertNotIn("sampler",ids)
        self.assertNotIn("lfo",ids)
        plugins=self.compiled("one",ids)
        published=self.call("POST","one/publish",{"env":"local","plugins":plugins,"receipt":prepared["receipt"]})
        config=self.reader_guard("one",published["build"])
        self.assertEqual(sorted(p["id"] for p in config["plugins"]),sorted(ids))
        self.assertEqual(config["scenes"][0]["logic"]["sound"]["modules"]["bell"]["module"],"sampler")

    def references(self, item):
        """FactoryDocuments::references, read through the disposable API copy."""
        script=("spl_autoload_register(function ($c) {require getenv('FACTORY_TEST_SRC') . \"/$c.php\";});"
                "echo json_encode(FactoryDocuments::references('one', FactoryPlugins::installedManifest('osct', $argv[2]), $argv[1]));")
        proc=subprocess.run(["php","-r",script,"--",item,json.loads(self.product_manifest)["version"]],capture_output=True,text=True,timeout=30,
                            env={**os.environ,"OSCT_DB_SQLITE_PATH":str(self.path),"FACTORY_TEST_SRC":str(self.src)})
        self.assertEqual(proc.returncode,0,proc.stderr+proc.stdout)
        return json.loads(proc.stdout)


if __name__=="__main__": unittest.main()
