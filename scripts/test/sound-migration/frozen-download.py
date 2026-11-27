"""Cache the distributed staging reader unchanged and verify the reviewed byte inventory on every replay."""
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.request import urlopen

ORIGIN='https://osct.porschuetz.de'
ENTRY='/assets/app/index-BDH58c2R.js'
def cache(dest):
    dest.mkdir(parents=True,exist_ok=True)
    pin=Path(__file__).resolve().parents[3]/'fixtures/sound-migration/distributed-reader.json'
    expected=json.loads(pin.read_bytes())['files']
    queue={'index.html'};files={}
    while queue:
        name=queue.pop()
        if name in files:continue
        local=dest/name
        if not local.exists():
            with urlopen(ORIGIN+('/' if name=='index.html' else '/'+name),timeout=20) as response:
                data=response.read()
            local.parent.mkdir(parents=True,exist_ok=True);local.write_bytes(data)
        data=local.read_bytes();files[name]=hashlib.sha256(data).hexdigest()
        assert files[name]==expected[name],name
        if name=='index.html':assert ENTRY.encode() in data
        # Vite's dependency maps list the hashed entry, static imports and lazy chunks.
        if name=='index.html' or name.endswith('.js'):
            for chunk in re.findall(rb'["\x27](?:/?assets/app/|\./)([\w$.-]+-[\w-]{8}\.(?:js|css))["\x27]',data):
                queue.add('assets/app/'+chunk.decode())
    assert files==expected
    print('Verified distributed app files:',len(files))
if __name__=='__main__':cache(Path(sys.argv[1]))
