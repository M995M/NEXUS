#!/usr/bin/env python3
"""Configure the public PS4 metadata category (NEXUS 2.8.11)."""
import argparse
import json
from pathlib import Path
import re
import shutil
import sys
import time
from urllib.request import Request, urlopen
from urllib.error import URLError, HTTPError

API='https://dlpsgame.com/wp-json/wp/v2/categories?slug=ps4&_fields=id,slug,count'
POSTS='https://dlpsgame.com/wp-json/wp/v2/posts'
LIMIT=12000
def resolve_category(raw):
    if not isinstance(raw,list) or len(raw)!=1 or not isinstance(raw[0],dict):
        raise ValueError('Expected exactly one public PS4 category')
    row=raw[0]
    cid=row.get('id'); count=row.get('count')
    if row.get('slug')!='ps4' or type(cid) is not int or cid<=0 or cid==63019 or type(count) is not int or count<0:
        raise ValueError('Invalid PS4 category metadata (slug, id, count)')
    if count>LIMIT:
        raise ValueError(f'PS4 count {count} exceeds the safe {LIMIT} record limit; send this output before continuing')
    return cid,count
def fetch_category():
    try:
        # Ordinary public read-only API. Stop on denied access, never bypass.
        with urlopen(Request(API,headers={'Accept':'application/json','User-Agent':'NEXUS catalog setup'}),timeout=25) as r:
            if r.geturl().split('?')[0]!=API.split('?')[0]:
                raise ValueError('Unexpected category endpoint redirect')
            b=r.read(128*1024+1)
        if len(b)>128*1024: raise ValueError('Category response too large')
        return json.loads(b)
    except HTTPError as e:
        raise ValueError(f'Category API HTTP {e.code}; no changes made') from None
    except (URLError,TimeoutError,OSError) as e:
        raise ValueError('Could not reach the public category API; no changes made') from None


def configure(app,raw):
    cid,count=resolve_category(raw)
    config=app/'config.js'
    old=config.read_text(encoding='utf-8')
    pattern=r"name\s*:\s*['\"]DLPSGames PS4['\"]"
    if re.search(pattern,old):
        print('Existing PS4 source preserved.')
        return cid,count
    anchor='export const DEFAULT_SOURCES = ['
    if old.count(anchor)!=1:
        raise ValueError('Unknown config format; existing configuration preserved')
    if not re.search(r"name\s*:\s*['\"]DLPSGames['\"]",old) or 'wordpress-metadata' not in old:
        raise ValueError('Configure the PS5 metadata source first; no changes made')
    source_line='  '+ "{name: 'DLPSGames PS4', url: "+json.dumps(POSTS+'?categories='+str(cid))+", format: 'wordpress-metadata', category: 'ps4'},"
    new=old.replace(anchor,anchor+'\n'+source_line,1)
    backup=config.with_name('config.js.before-ps4-'+str(time.time_ns()))
    shutil.copy2(config,backup)
    tmp=config.with_suffix('.js.nexus-tmp')
    tmp.write_text(new,encoding='utf-8')
    tmp.replace(config)
    return cid,count

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app-dir',type=Path,default=Path(__file__).resolve().parents[1])
    parser.add_argument('--category-json',type=Path,help='Optional public category response saved locally')
    args=parser.parse_args()
    app=args.app_dir.expanduser().resolve()
    if re.search(r"name\s*:\s*['\"]DLPSGames PS4['\"]",(app/'config.js').read_text()):
        print('Existing PS4 source preserved; no query needed.')
        return
    raw=json.loads(args.category_json.read_text(encoding='utf-8')) if args.category_json else fetch_category()
    cid,count=configure(app,raw)
    print(f'PS4 category ID: {cid}; published entries reported: {count}')
    print('Restart NEXUS -> DLPSGames -> Category: PS4 -> Sync catalog')
if __name__=='__main__':
    try:main()
    except (ValueError,OSError) as e:
        print('NEXUS:',str(e),file=sys.stderr);sys.exit(1)
