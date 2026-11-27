"""Build the historical built-in Sound lab with its pinned writer, then load those bytes in the candidate reader."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile
ROOT=Path(__file__).resolve().parents[3]
REV='d2ba44b904b6a91ed336bf52cc65bf30a1be7076'
def run():
    deps=Path(os.environ.get('OSCT_TEST_DEPENDENCIES',ROOT))
    with tempfile.TemporaryDirectory(prefix='osct387-builtin-') as temp:
        base=Path(temp);archive=base/'source.zip'
        subprocess.run(['git','archive','-o',archive,REV,'scripts','shared','engine','client/src/utils','client/tsconfig.json',
                        'client/package.json','fixtures/sound-lab','fixtures/demo/entries/screen'],cwd=ROOT,check=True)
        with zipfile.ZipFile(archive) as source:source.extractall(base)
        for name in ('scripts','client','engine'):
            target=deps/name/'node_modules';link=base/name/'node_modules'
            if os.name=='nt':
                subprocess.run(['cmd','/d','/c','mklink','/J',str(link),str(target)],check=True,stdout=subprocess.DEVNULL)
            else:link.symlink_to(target,target_is_directory=True)
        subprocess.run(['node',base/'scripts/tools-sound-lab.mjs','--build'],cwd=base,check=True)
        config=base/'client/src/game.config.json';v=json.loads(config.read_bytes())['version']
        wav=base/'client/public/assets/content/entries/screen/tide.wav'
        digest=hashlib.sha256(wav.read_bytes()).hexdigest()
        assert v['schema']=='6.5' and v['version']=='6.26.0' and digest=='7169d2d8f7a7e14217295a78d3842a94726d900a59275996a55fbc8d8dc96f32'
        spec=base/'case.json'
        spec.write_text(json.dumps(dict(book='sound-lab',schema='6.5',scenes=1,plugins=0,fixture=str(config),legacyWav=str(wav),legacyDigest=digest)))
        subprocess.run(['node',Path(__file__).with_name('release-reader.mjs'),spec],cwd=ROOT,check=True)
        print('Historical built-in',v,'file SHA-256',hashlib.sha256(config.read_bytes()).hexdigest())
if __name__=='__main__':run()
