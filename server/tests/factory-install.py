"""Run with python server/tests/factory-install.py. Uses a temporary server package and SQLite database."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
import unittest

API = Path(__file__).resolve().parents[1] / "api"
# Rows inserted here sit behind the migrations (Db::pdo() ran them at init): they carry the schema the editor reads now
# (`Editor::CONTENT_SCHEMA`), as Migration7 leaves every stored 6.x experience (#435).
CONTENT_SCHEMA = re.search(r"CONTENT_SCHEMA = '([0-9]+\.[0-9]+)'", (API / "src/Editor.php").read_text(encoding="utf-8")).group(1)
WORKER = """
spl_autoload_register(function ($class) {require getenv('FACTORY_TEST_SRC') . "/$class.php";});
if ($argv[1] === 'init') { Db::pdo(); exit; }
$_SERVER['HTTP_AUTHORIZATION'] = 'Bearer test-session-factory-install-' . $argv[2];
try {
    FactoryInstaller::install($argv[1], $argv[3] === 'update');
}
catch (ApiError $e) { fwrite(STDERR, $e->getMessage()); exit($e->status === 409 ? 9 : 1); }
"""


class FactoryFixture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.src = self.root / "api/src"
        shutil.copytree(API / "src", self.src)
        (self.root / "api/db").mkdir()
        shutil.copyfile(API / "db/schema.sqlite.sql", self.root / "api/db/schema.sqlite.sql")
        self.path = self.root / "test.sqlite"
        self.worker("init")
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA foreign_keys=ON")
        for actor in ("alice", "bob"):
            self.db.execute("INSERT INTO users(id,email,created_at,updated_at,confirmed_at) VALUES(?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (actor, actor+"@example.test"))
            self.db.execute("INSERT INTO user_roles(user_id,role_id,granted_at) VALUES(?,2,CURRENT_TIMESTAMP)", (actor,))
            self.db.execute("INSERT INTO sessions(id,user_id,token_hash,created_at,last_used_at) VALUES(?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (actor,actor,hashlib.sha256(("test-session-factory-install-"+actor).encode()).hexdigest()))
        for book in ("one", "two"):
            self.db.execute("INSERT INTO experiences(id,title,experience_json,initial_scene,files_json,content_schema,created_at,updated_at) VALUES(?,?,'{}','','[]',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", (book,book,CONTENT_SCHEMA))
        self.db.commit()
        self.manifest = self.src / "factory/osct/manifest.json"
        self.product_manifest = self.manifest.read_bytes()
        historical = self.src / "factory-history/4e26e903a92d030199e12aaa5a941dbb8d0cd070abd1372b1c86d9c070ad0842.json"
        self.manifest.write_bytes(historical.read_bytes())

    def worker(self, book="one", actor="alice", update=False, expected=0):
        proc = subprocess.run(["php", "-r", WORKER, "--", book, actor, "update" if update else "install"],
                              capture_output=True, text=True, timeout=30,
                              env={**os.environ, "OSCT_DB_SQLITE_PATH": str(self.path), "FACTORY_TEST_SRC": str(self.src)})
        self.assertEqual(proc.returncode, expected, proc.stderr + proc.stdout)

    def rows(self, table, where="", args=()):
        return self.db.execute("SELECT * FROM "+table+" "+where+" ORDER BY rowid", args).fetchall()

    def snapshot(self):
        return [self.rows(t) for t in ("plugins","factory_versions","factory_installs","factory_originals","changes","experiences")]

    def project_source(self, plugin, source, types):
        files = [{"name": "index.ts", "text": source}]
        key = json.dumps(files, separators=(",", ":")).encode()
        receipt = None if types is None else json.dumps({
            "sourceRevision": hashlib.sha256(key).hexdigest(),
            "codeHash": hashlib.sha256(source.encode()).hexdigest(), "soundModules": types,
        })
        self.db.execute("INSERT INTO plugins(experience_id,id,source,created_at,updated_at,sound_record_json) VALUES('one',?,?,1,2,?)",
                        (plugin, source, receipt))
        self.db.commit()

    def change_manifest(self, **changes):
        self.manifest.write_text(json.dumps({**json.loads(self.manifest.read_bytes()), **changes}), encoding="utf8")


class InstallerTest(FactoryFixture):
    def test_concurrent_install_and_repeat(self):
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(self.worker) for _ in range(2)]
            for task in futures:
                task.result()
        originals = self.rows("factory_originals")
        self.assertEqual(sorted(row[2:] for row in originals), [(id,id) for id in ("lfo","sampler","voice-sidechain")])
        self.assertEqual(len(self.rows("changes")),3)
        self.assertEqual(self.db.execute("SELECT DISTINCT updated_by FROM plugins").fetchall(), [("alice",)])
        for item in json.loads(self.manifest.read_bytes())["plugins"]:
            row = self.db.execute("SELECT source,sound_record_json FROM plugins WHERE id=?", (item["id"],)).fetchone()
            files = json.dumps([{"name":"index.ts","text":row[0]}], separators=(",",":"), ensure_ascii=False)
            self.assertEqual(json.loads(row[1]), {
                "sourceRevision": hashlib.sha256(files.encode()).hexdigest(),
                "codeHash": item["codeSha256"], "soundModules": {item["type"]: item["spec"]},
            })
        prior = self.snapshot()
        self.worker(actor="bob")
        self.assertEqual(prior, self.snapshot())

    def test_update_only_originals_and_immutable_version(self):
        self.worker()
        self.worker("two")
        self.project_source("my-lfo", "export function register() {}", {"myLfo": {"interface": {}}})
        self.db.commit()
        copies = lambda: self.rows("plugins", "WHERE id='my-lfo' OR experience_id='two'")
        unchanged = copies()
        identities = self.rows("factory_originals")
        prior = self.snapshot()
        self.change_manifest(author="Test bundle credit")
        self.worker(update=True, expected=9)
        self.assertEqual(prior, self.snapshot())
        self.change_manifest(version="1.1.0")
        self.worker(expected=9)
        self.assertEqual(prior, self.snapshot())
        # Plain JavaScript survives the TypeScript erasure pass byte-for-byte.
        manifest = json.loads(self.manifest.read_bytes())
        item = manifest["plugins"][0]
        entry = self.manifest.parent / item["entry"]
        entry.write_bytes(("export function register(api) { api.registerSoundModule(\"lfo\", " + json.dumps(item["spec"]) + ", () => ({})); }\n").encode())
        item["sourceSha256"] = hashlib.sha256(entry.read_bytes()).hexdigest()
        item["codeSha256"] = item["sourceSha256"]
        self.manifest.write_text(json.dumps(manifest), encoding="utf8")
        self.db.execute("CREATE TRIGGER interrupt_update BEFORE UPDATE ON plugins WHEN NEW.id='sampler' BEGIN SELECT RAISE(ABORT,'interrupt'); END")
        self.worker(actor="bob", update=True, expected=255)
        self.assertEqual(prior, self.snapshot())
        self.db.execute("DROP TRIGGER interrupt_update")
        self.worker(actor="bob", update=True)
        self.assertEqual(unchanged, copies())
        self.assertEqual(identities, self.rows("factory_originals"))
        self.assertEqual(self.db.execute("SELECT version, author FROM factory_installs WHERE experience_id='one'").fetchone(), ("1.1.0","Test bundle credit"))
        for source, actor, record in self.db.execute("SELECT source,updated_by,sound_record_json FROM plugins WHERE experience_id='one' AND id='lfo'"):
            self.assertEqual(source, entry.read_bytes().decode())
            self.assertEqual(actor, "bob")
            self.assertEqual(json.loads(record)["soundModules"], {"lfo":item["spec"]})
        after = self.snapshot()
        self.worker(update=True)
        self.assertEqual(after, self.snapshot())

    def test_reader_and_editable_inventory(self):
        for plugin, types, saved in [
            ("lfo", {}, False),
            ("custom", {"voiceSidechain": {}}, False),
            ("custom", {"sampler": {}}, True),
        ]:
            with self.subTest(plugin=plugin, types=types, saved=saved):
                if saved:
                    self.project_source(plugin, "// editable copy", {"myType": {}})
                declared = [{"id": plugin, "registered": {"soundModules": types}}]
                self.db.execute("UPDATE experiences SET plugins_json=? WHERE id='one'", (json.dumps(declared),))
                self.db.commit()
                before = self.snapshot()
                self.worker(expected=9)
                self.assertEqual(before, self.snapshot())
        self.db.execute("UPDATE experiences SET plugins_json='[]'")
        self.db.execute("DELETE FROM plugins")
        self.project_source("pending", "// awaits first run", None)
        before = self.snapshot()
        self.worker(expected=9)
        self.assertEqual(before, self.snapshot())

    def test_visual_only_project_installs_once_its_empty_run_is_recorded(self):
        # #387 (staging's books: 37 visual-only plugins): a run that registered no sound is a verified-empty record
        visual = "export const register = api => api.registerComponent('glow', {description: 'Glows.', params: {}}, () => ({}));"
        self.project_source("aquarium", visual, None)
        before = self.snapshot()
        self.worker(expected=9)
        self.assertEqual(before, self.snapshot())
        self.db.execute("DELETE FROM plugins WHERE id='aquarium'")
        self.project_source("aquarium", visual, {})
        self.worker()
        self.assertEqual(len(self.rows("factory_originals")), 3)
        self.assertEqual(json.loads(self.db.execute("SELECT sound_record_json FROM plugins WHERE id='aquarium'").fetchone()[0])["soundModules"], {})

    def test_same_version_verifies_each_original(self):
        self.worker()
        initial = self.snapshot()
        receipt_json, source = self.db.execute("SELECT sound_record_json,source FROM plugins WHERE id='sampler'").fetchone()
        receipt = json.loads(receipt_json)
        for column, value in [
            ("sound_record_json", None),
            ("sound_record_json", json.dumps({**receipt, "sourceRevision": "0"*64})),
            ("sound_record_json", json.dumps({**receipt, "codeHash": "1"*64})),
            ("sound_record_json", json.dumps({**receipt, "soundModules": {"sampler": {"interface": {}}}})),
            ("source", source+"// edit"),
            ("files_json", '[{"name":"extra.ts","text":"// extra"}]'),
        ]:
            with self.subTest(column=column, value=str(value)[:25]):
                self.db.execute(f"UPDATE plugins SET {column}=? WHERE id='sampler'", (value,))
                self.db.commit()
                damaged = self.snapshot()
                self.worker(expected=9)
                self.assertEqual(damaged, self.snapshot())
                self.db.execute("UPDATE plugins SET sound_record_json=?, source=?, files_json=NULL WHERE id='sampler'", (receipt_json,source))
                self.db.commit()
        self.worker(actor="bob")
        self.assertEqual(initial, self.snapshot())

    def test_conflicts_unauthorized_and_interrupted_install(self):
        self.worker(actor="unrecognized", expected=1)
        for id, record in [("sampler",None), ("my-plugin",json.dumps({"soundModules":{"sampler":{}}}))]:
            self.db.execute("INSERT INTO plugins(experience_id,id,source,created_at,updated_at,sound_record_json) VALUES('one',?,'project',1,1,?)", (id,record))
            self.db.commit()
            prior = self.snapshot()
            self.worker(expected=9)
            self.assertEqual(prior, self.snapshot())
            self.db.execute("DELETE FROM plugins")
            self.db.commit()
        self.db.execute("CREATE TRIGGER interrupt_install BEFORE INSERT ON plugins WHEN NEW.id='sampler' BEGIN SELECT RAISE(ABORT,'interrupt'); END")
        prior = self.snapshot()
        self.worker(expected=255)
        self.assertEqual(prior, self.snapshot())
        self.db.execute("DROP TRIGGER interrupt_install")
        self.worker()
        self.assertEqual(len(self.rows("plugins")),3)


class SamaInstallerTest(FactoryFixture):
    def test_clean_install_and_additive_upgrade(self):
        self.worker()
        before = {row[2:4] for row in self.rows("factory_originals")}
        self.manifest.write_bytes(self.product_manifest)
        self.worker(expected=9)
        self.worker("two")
        self.worker(update=True)
        originals = [row for row in self.rows("factory_originals") if row[0] == "one"]
        self.assertEqual(len(originals), 16)  # 1.0.0 three + sama twelve + Spatial (#478, 1.4.0)
        self.assertTrue(before <= {row[2:4] for row in originals})
        self.assertEqual(len(self.rows("factory_installs")), 2)
        installed = next(row[3] for row in self.rows("factory_versions") if row[1] == json.loads(self.product_manifest)["version"])
        manifest = json.loads(installed)
        self.assertEqual([item["id"] for item in manifest["instruments"]], ["sama-instrument"])
        self.assertEqual(len(manifest["presets"]), 8)
        prior = self.snapshot()
        self.worker(update=True)
        self.assertEqual(prior, self.snapshot())

    def test_update_late_failure_rolls_back_new_rows_and_document_receipt(self):
        self.worker()
        self.manifest.write_bytes(self.product_manifest)
        self.db.execute("CREATE TRIGGER fail_final_provider BEFORE INSERT ON plugins WHEN NEW.id='sama-reverb' BEGIN SELECT RAISE(ABORT,'late'); END")
        prior = self.snapshot()
        self.worker(update=True, expected=255)
        self.assertEqual(prior, self.snapshot())
        self.db.execute("DROP TRIGGER fail_final_provider")
        self.worker(update=True)

    def test_removal_uses_graph_and_history_edges(self):
        self.manifest.write_bytes(self.product_manifest)
        self.worker()
        ref = {"kind": "factory", "bundle": "osct", "item": "sama-hiss"}
        self.db.execute("INSERT INTO changes(id,experience_id,kind,ref,before_json,created_at) VALUES('preset-history','one','scene','scene',?,1)",
                        (json.dumps({"presets": [ref]}),))
        self.db.commit()
        prior = self.snapshot()
        # Changing the live provider would also invalidate the old instrument pinned transitively by the saved preset.
        manifest = json.loads(self.product_manifest)
        voice = next(item for item in manifest["plugins"] if item["id"] == "sama-voice")
        source = self.manifest.parent / voice["entry"]
        source.write_bytes(source.read_bytes() + b"// changed\n")
        voice["sourceSha256"] = hashlib.sha256(source.read_bytes()).hexdigest()
        self.change_manifest(version="9.9.0", plugins=manifest["plugins"])
        self.worker(update=True, expected=9)
        self.assertEqual(prior, self.snapshot())
        # Standalone pluck is an independent installed card. The instrument uses the selectable voice provider.
        manifest = json.loads(self.product_manifest)
        source.write_bytes(source.read_bytes().removesuffix(b"// changed\n"))
        self.change_manifest(version="9.9.0", plugins=[item for item in manifest["plugins"] if item["id"] != "sama-pluck"])
        self.worker(update=True)
        self.assertFalse(self.rows("plugins", "WHERE id='sama-pluck'"))
        self.assertTrue(self.rows("changes", "WHERE id='preset-history'"))


if __name__ == "__main__":
    unittest.main()
