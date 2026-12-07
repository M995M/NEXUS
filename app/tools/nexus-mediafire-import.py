#!/usr/bin/env python3
"""Import the exact licensed DreamWeb DOS archive via the official MediaFire API.

No scraping, no FileCrypt links, no archive downloads, no stored credentials.
The existing NEXUS reviewed-mirror registry keeps the original SHA-256.
"""
import argparse
import getpass
import importlib.util
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit, urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import HTTPError, URLError

ORIGINAL = {
    'filename': 'dreamweb-uk-1.1.zip',
    'size': 10198532,
    'checksum': '0f98e5fbeedfff5f5b904220d3bd3288da5a272f9192da03f2160c5edb8cdfb3'
}
API = 'https://www.mediafire.com/api/1.5/'
MAX_JSON = 1024 * 1024
KEY = re.compile(r'^[a-zA-Z0-9]{10,30}$')

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def quickkey(value):
    """Only one genuine MediaFire file reference, never a container or folder."""
    value = value.strip()
    if not value or len(value) > 2048 or re.search(r'[\x00-\x20\x7f\\]', value):
        raise ValueError('Enter an ordinary MediaFire file sharing URL')
    u = urlsplit(value)
    if (u.scheme != 'https' or u.hostname not in ('mediafire.com','www.mediafire.com') or
        u.username or u.password or u.port not in (443,None) or u.fragment):
        raise ValueError('MediaFire file sharing URL required; FileCrypt is not supported')
    m=re.fullmatch(r'/file/([a-zA-Z0-9]{10,30})(?:/[^?#]*)?',u.path)
    if m:
        return m.group(1)
    if u.path in ('','/') and KEY.fullmatch(u.query):
        return u.query
    raise ValueError('Expected a single MediaFire file, not a folder or intermediate page')

def api_call(action,params):
    if action not in ('file/get_info','file/get_links'):
        raise ValueError('Unsupported API request')
    body=urlencode({**params,'response_format':'json'}).encode('ascii')
    req=Request(API+action+'.php', data=body,headers={'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded'},method='POST')
    try:
        # Never pass authorization to a redirected host. Never retry a denial.
        with build_opener(NoRedirect()).open(req,timeout=25) as res:
            raw=res.read(MAX_JSON+1)
    except HTTPError as exc:
        raise ValueError(f'MediaFire API HTTP {exc.code}; stopped') from None
    except (URLError,OSError,TimeoutError):
        raise ValueError('MediaFire API network failure; stopped') from None
    if len(raw)>MAX_JSON:
        raise ValueError('MediaFire metadata response too large')
    try:
        obj=json.loads(raw)
    except (ValueError,UnicodeError):
        raise ValueError('Expected MediaFire JSON, not an HTML page') from None
    if isinstance(obj,dict):
        obj=obj.get('response',obj)
    if not isinstance(obj,dict) or obj.get('result')!='Success' or obj.get('action')!=action:
        code=obj.get('error') if isinstance(obj,dict) else None
        raise ValueError('MediaFire API rejected the request'+(f' (code {code})' if isinstance(code,int) else ''))
    return obj

def validate_identity(info,key,original=ORIGINAL):
    if not isinstance(info,dict) or info.get('quickkey')!=key:
        raise ValueError('Unexpected file identity')
    size=info.get('size')
    if type(size) is int:
        n=size
    elif isinstance(size,str) and re.fullmatch(r'\d{1,15}',size):
        n=int(size)
    else:
        n=-1
    # Deliberately refuse MD5-only metadata and similarly named repacks.
    if (info.get('filename')!=original['filename'] or n!=original['size'] or
        not isinstance(info.get('hash'),str) or info['hash'].lower()!=original['checksum']):
        raise ValueError('Not the exact original licensed DreamWeb archive (filename, size or SHA-256 differ)')
    try:
        flag=int(info.get('flag',0))
    except (ValueError,TypeError):
        raise ValueError('Invalid file flags') from None
    if (info.get('privacy')!='public' or info.get('password_protected')=='yes' or
        info.get('ready')=='no' or flag<0 or flag&8 or info.get('delete_date')):
        raise ValueError('File is private, protected, unavailable or flagged; stopped')

def validate_direct(url,helper):
    if not isinstance(url,str) or not url:
        raise ValueError('MediaFire did not return a direct download URL')
    u=urlsplit(url)
    if (u.scheme!='https' or not u.hostname or not u.hostname.endswith('.mediafire.com') or
        not re.fullmatch(r'download[a-z0-9-]*\.mediafire\.com',u.hostname)):
        raise ValueError('No supported HTTPS direct MediaFire address was issued')
    if not u.path or u.path=='/':
        raise ValueError('Expected a direct file address')
    return helper.validate_url(url,'mediafire')

def resolve(share,helper,call=api_call,read_token=lambda: getpass.getpass('Optional MediaFire type-1 session token (locally hidden; Enter to stop): ')):
    key=quickkey(share)
    result=call('file/get_info',{'quick_key':key})
    info=result.get('file_info')
    validate_identity(info,key)
    links=info.get('links')
    direct=links.get('direct_download') if isinstance(links,dict) else None
    if not direct:
        # Official get_links requires authorization. Do not scrape a landing page.
        token=read_token().strip()
        if not token:
            raise ValueError('Public metadata matched, but a direct URL requires MediaFire authorization. No changes made.')
        if len(token)>512 or not re.fullmatch(r'[a-zA-Z0-9_-]+',token):
            raise ValueError('Invalid session token')
        result=call('file/get_links',{'quick_key':key,'session_token':token,'link_type':'direct_download'})
        matches=[row for row in result.get('links',[]) if isinstance(row,dict) and row.get('quickkey')==key] if isinstance(result.get('links'),list) else []
        if len(matches)!=1 or matches[0].get('error') or matches[0].get('direct_download_error') or matches[0].get('direct_download_error_message'):
            raise ValueError('MediaFire did not authorize a direct download; stopped')
        direct=matches[0].get('direct_download')
    return validate_direct(direct,helper)

def load_helper():
    path=Path(__file__).resolve().with_name('nexus-add-mirror.py')
    if not path.is_file():
        raise ValueError('Existing NEXUS mirror helper missing; install the previous mirror update first')
    spec=importlib.util.spec_from_file_location('nexus_existing_mirrors',path)
    helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)
    return helper

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--share',help='Public MediaFire file page for the original DreamWeb DOS archive')
    args=parser.parse_args()
    helper=load_helper()
    # Read first; never overwrite an unknown/private registry format.
    helper.read_config()
    share=args.share or input('Original DreamWeb MediaFire share URL: ').strip()
    url=resolve(share,helper)
    helper.save_record({**ORIGINAL,'provider':'mediafire','url':url,'expiresAt':None})
    print('Exact original DreamWeb archive matched. MediaFire mirror saved.')
    print('Restart preview; the MediaFire mirror of original release appears in Download options.')
    print('The direct URL may expire; rerun this importer to refresh it. Never share private builds.')
if __name__=='__main__':
    try:main()
    except (ValueError,OSError,EOFError,KeyboardInterrupt) as exc:
        print('NEXUS: '+(str(exc) if isinstance(exc,ValueError) else 'Operation stopped or local file error'),file=sys.stderr)
        sys.exit(1)
