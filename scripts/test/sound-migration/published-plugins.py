"""Prepare immutable published plugin copies using GET only. The HTTP proof itself uses loopback exclusively."""
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit
from urllib.request import urlopen

def mirror(pins,dest):
    matrix=json.loads((Path(__file__).resolve().parents[3]/'fixtures/sound-migration/inputs.json').read_bytes())
    for book in matrix['published']:
        key=book['experience']+'-'+book['build']
        raw=(pins/key/'game.config.json').read_bytes()
        assert hashlib.sha256(raw).hexdigest()==book['configSha256']
        for plugin in json.loads(raw)['plugins']:
            src=plugin['src'];name=Path(urlsplit(src).path).name
            expected=re.fullmatch(r'plugin-([0-9a-f]{12})\.js',name)[1]
            target=dest/key/name
            if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest().startswith(expected):continue
            url=src if src.startswith('https://') else 'https://buildingfictions.b-cdn.net/osct/staging/'+book['experience']+'/'+book['build']+src
            assert urlsplit(url).netloc=='buildingfictions.b-cdn.net'
            with urlopen(url,timeout=20) as response:data=response.read()
            assert hashlib.sha256(data).hexdigest().startswith(expected),name
            target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
if __name__=='__main__':mirror(Path(sys.argv[1]),Path(sys.argv[2]))
