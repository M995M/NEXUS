#!/usr/bin/env python3
"""Bind a provider-issued file URL to exactly the bytes of a local licensed release."""
import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.parse import urlsplit, urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import HTTPError, URLError

CONFIG = Path(__file__).resolve().parents[1] / 'src/downloads/reviewed-mirrors.config.js'
PREFIX = '// Managed by tools/nexus-add-mirror.py. Local direct links only; do not share.\nexport const REVIEWED_MIRRORS = '
PROVIDERS = 'akirabox rootz data vikingfile mediafire 1file gofile mirror dith lets buzz'.split()
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.I)
MAX_JSON = 1024 * 1024
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def api(token, path, body=None):
    if not path.startswith('/') or path.startswith('//'):
        raise ValueError('Invalid API path')
    request = Request('https://api.gofile.io' + path,
                      data=None if body is None else json.dumps(body).encode(),
                      headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/json',
                               'Content-Type': 'application/json'})
    try:
        # Never forward a full-account token to a redirected host.
        with build_opener(NoRedirect()).open(request, timeout=20) as res:
            raw = res.read(MAX_JSON+1)
    except HTTPError as exc:
        # Do not log request URL, response body, account email, or credentials.
        code = exc.code
        raise ValueError(f'GoFile API HTTP {code}; check account/permissions and Premium requirements') from None
    except (URLError, TimeoutError, OSError):
        raise ValueError('GoFile network request failed') from None
    if len(raw) > MAX_JSON:
        raise ValueError('GoFile response too large')
    try:
        obj = json.loads(raw)
    except (ValueError, UnicodeError):
        raise ValueError('GoFile did not return JSON') from None
    if not isinstance(obj, dict) or obj.get('status') != 'ok' or not isinstance(obj.get('data'), dict):
        code = obj.get('status') if isinstance(obj, dict) else None
        known = {'error-notPremium', 'error-token', 'error-rateLimit', 'error-limits', 'error-accountId'}
        raise ValueError('GoFile API: ' + (code if isinstance(code, str) and code in known else 'request failed'))
    return obj['data']

def fingerprint(path):
    if not path.is_file() or path.stat().st_size <= 0:
        raise ValueError('Local original release file not found or empty')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._ ()-]{0,119}', path.name) or re.search(r'\.(?:part|resume|html?|php|aspx?)$', path.name, re.I):
        raise ValueError('Use the exact original, safe release filename')
    sha, md5, size = hashlib.sha256(), hashlib.md5(usedforsecurity=False), 0
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024*1024), b''):
            sha.update(chunk); md5.update(chunk); size += len(chunk)
    return dict(filename=path.name, size=size, checksum=sha.hexdigest()), md5.hexdigest()

def validate_url(url, provider):
    if len(url)>4096 or re.search(r'[\x00-\x20\x7f\\]', url):
        raise ValueError('Invalid direct HTTPS URL')
    u = urlsplit(url)
    host = u.hostname or ''
    if u.scheme != 'https' or not re.fullmatch(r'[a-z0-9.-]+\.[a-z]+', host) or u.username or u.password or u.fragment or u.port not in (None, 443):
        raise ValueError('Use a public HTTPS file URL, not a login or share page')
    if (re.search(r'(^|\.)(?:dlpsgames?|filecrypt)\.', host) or
        re.search(r'\.(?:html?|php|aspx?)$', u.path, re.I) or
        ((host=='mediafire.com' or host.endswith('.mediafire.com')) and re.match(r'^/(?:file|folder|view)(?:/|$)', u.path, re.I)) or
        ((host=='buzzheavier.com' or host.endswith('.buzzheavier.com')) and re.match(r'^/f(?:/|$)', u.path, re.I))):
        raise ValueError('Share pages and containers are not direct file URLs')
    if provider=='gofile' and not (re.fullmatch(r'(?:[a-z0-9-]+\.)+gofile\.io',host) and re.fullmatch(r'/download/direct/[a-fA-F0-9-]+/[^/?#]+',u.path) and not u.query):
        raise ValueError('GoFile requires an official /download/direct/ URL')
    return url

def gofile_link(token, folder_id, content_id, identity, md5, confirm=input, requester=api):
    if not UUID.fullmatch(folder_id) or not UUID.fullmatch(content_id):
        raise ValueError('Use your own folder and file UUIDs from GoFile File Manager, not share codes')
    account=requester(token,'/accounts/getid')
    if account.get('tier')!='premium':
        raise ValueError('Official GoFile direct-link API requires Premium; no link created')
    # Only a child visible in a folder explicitly marked as owned by this account.
    q=urlencode({'page':1,'pageSize':100,'contentFilter':identity['filename'],'maxdepth':1})
    folder=requester(token,'/contents/'+folder_id+'?'+q)
    child=(folder.get('children') or {}).get(content_id) if isinstance(folder.get('children'),dict) else None
    if folder.get('id')!=folder_id or folder.get('type')!='folder' or folder.get('isOwner') is not True:
        raise ValueError('Cannot verify folder ownership; no link created')
    if (not isinstance(child,dict) or child.get('id')!=content_id or child.get('type')!='file' or
        child.get('name')!=identity['filename'] or child.get('size')!=identity['size'] or
        str(child.get('md5','')).lower()!=md5):
        raise ValueError('Your file must match original name, size and MD5 in the owned folder; no link created')
    # Provider link is a bearer capability. Ask BEFORE creating it.
    if confirm('Create a shareable direct link for your matching file, expiring in 24 hours? Type YES: ').strip()!='YES':
        raise ValueError('Cancelled; no link created')
    expiry=int(time.time())+86400
    result=requester(token,'/contents/'+content_id+'/directlinks',{'expireTime':expiry})
    returned=result.get('expireTime')
    if type(returned) is not int or returned<=int(time.time()) or returned>expiry:
        raise ValueError('Unexpected expiration returned. Inspect your links in GoFile File Manager.')
    return validate_url(str(result.get('directLink','')),'gofile'),returned

def read_config(path=CONFIG):
    raw=path.read_text(encoding='utf-8')
    if not raw.startswith(PREFIX) or not raw.rstrip().endswith(';'):
        raise ValueError('Unexpected mirror config format; existing file preserved')
    rows=json.loads(raw[len(PREFIX):].rstrip()[:-1])
    if not isinstance(rows,list) or any(not isinstance(r,dict) for r in rows):
        raise ValueError('Invalid mirror config; existing file preserved')
    return rows

def save_record(record, path=CONFIG):
    rows=read_config(path)
    rows=[r for r in rows if (r.get('provider'),r.get('checksum'),r.get('filename'))!=(record['provider'],record['checksum'],record['filename'])]
    rows.append(record)
    if len(rows)>200:
        raise ValueError('Mirror registry is full')
    fd,tmp=tempfile.mkstemp(prefix='.mirrors-',dir=path.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:
            f.write(PREFIX+json.dumps(rows,ensure_ascii=True,indent=2)+';\n')
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--file',required=True,type=Path, help='Exact locally downloaded original release')
    parser.add_argument('--provider',required=True,choices=PROVIDERS)
    parser.add_argument('--gofile-folder-id')
    parser.add_argument('--gofile-file-id')
    args=parser.parse_args()
    # Read before any provider mutation; never clobber unknown registry format.
    read_config()
    identity,md5=fingerprint(args.file)
    print(f"Original: {identity['filename']} ({identity['size']} bytes)")
    print('Only matching licensed Homebrew releases or the verified original DreamWeb archive will show this mirror.')
    if input('Confirm you may download this exact file from the selected provider. Type YES: ').strip()!='YES':
        raise ValueError('Cancelled')
    expiry=None
    if args.gofile_folder_id or args.gofile_file_id:
        if args.provider!='gofile' or not args.gofile_folder_id or not args.gofile_file_id:
            raise ValueError('Use both GoFile UUID arguments with --provider gofile')
        token=getpass.getpass('GoFile API token (local, hidden): ').strip()
        if not token or re.search(r'\s',token):
            raise ValueError('Invalid token')
        url,expiry=gofile_link(token,args.gofile_folder_id,args.gofile_file_id,identity,md5)
    else:
        url=validate_url(getpass.getpass('Provider-issued final HTTPS file URL (hidden): ').strip(),args.provider)
    save_record({**identity,'provider':args.provider,'url':url,'expiresAt':expiry})
    print('Mirror saved. Restart preview or rebuild. Open the corresponding release and select Download Source.')
    print('Do not share the mirror config or private builds: they contain the direct URL, not your account token.')

if __name__=='__main__':
    try: main()
    except (ValueError,OSError,EOFError,KeyboardInterrupt) as exc:
        print('NEXUS: '+(str(exc) if isinstance(exc,ValueError) else 'Operation cancelled or local file error'),file=sys.stderr)
        sys.exit(1)
