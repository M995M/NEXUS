#!/usr/bin/env python3
"""Install the complete NEXUS source into a PS5 React app without replacing private settings."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT=Path(__file__).resolve().parent
PAYLOAD=ROOT/'app'
LOCAL_FILES={'config.js','src/downloads/authorized-packages.js',
             'src/downloads/reviewed-mirrors.config.js','src/downloads/filehosts.config.js'}

def main():
    work=Path(os.environ.get('NEXUS_WORK_DIR',str(Path.home()/'nexus-work')))
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app-dir',type=Path,default=Path(os.environ.get('NEXUS_APP_DIR',str(work/'apps/nexus'))))
    parser.add_argument('--framework',type=Path,default=Path(os.environ.get('PS5_REACT_DIR',str(work/'ps5-react'))))
    parser.add_argument('--skip-ps4',action='store_true',help='Skip public PS4 category lookup')
    args=parser.parse_args()
    app=args.app_dir.expanduser().resolve()
    fw=args.framework.expanduser().resolve()
    if app==PAYLOAD or app in ROOT.parents or ROOT in app.parents:
        raise ValueError('Install to a separate app directory, not into this source archive')
    if not re.fullmatch('[a-z0-9-]+',app.name):
        raise ValueError('App directory name must use lowercase letters, numbers and hyphens')
    if app.name!='nexus':
        raise ValueError('This application registers as nexus; use a directory named nexus')
    fresh=not (app/'app.json').is_file()
    if fresh:
        if app.exists() and any(app.iterdir()):
            raise ValueError('Nonempty directory without app.json; move it aside or restore the scaffold')
        if not (fw/'package.json').is_file():
            raise ValueError('PS5 React framework not found: '+str(fw))
        app.parent.mkdir(parents=True,exist_ok=True)
        args_create=['npm','run','create','--','--name','nexus','--title-id','PPSA99777','--title','NEXUS','--dir',str(app.parent)]
        env=os.environ.copy()
        venv=fw/'.venv/bin'
        if venv.is_dir():env['PATH']=str(venv)+os.pathsep+env.get('PATH','')
        subprocess.run(args_create,cwd=fw,env=env,check=True)
    manifest=app/'app.json'
    profile=json.loads(manifest.read_text())
    if profile.get('titleId')!='PPSA99777':
        raise ValueError('Wrong title ID; no existing application was overwritten')
    package=app/'package.json'
    package_json=json.loads(package.read_text()) if package.exists() else {}
    if not isinstance(package_json,dict):
        raise ValueError('Unexpected package.json format')
    if not (app/'tailwind.config.js').is_file() or not (app/'assets.config.js').is_file():
        raise ValueError('Incomplete PS5 React scaffold (theme or asset configuration missing)')
    # Validate all destination paths and existing configs before replacing anything.
    targets=[]
    for src in sorted(PAYLOAD.rglob('*')):
        if not src.is_file():continue
        rel=src.relative_to(PAYLOAD)
        key=rel.as_posix()
        if key=='package.json':continue
        dst=app/rel
        if key in LOCAL_FILES and dst.exists():
            print('Preserved:',rel)
            continue
        if dst.resolve()!=dst or any(p.is_symlink() for p in (dst,*dst.parents) if p!=app.parent):
            raise ValueError('Unsafe symlink in destination: '+str(dst))
        if dst.exists() and not dst.is_file():
            raise ValueError('File conflicts with a directory: '+str(dst))
        targets.append((src,dst))
    profile['networking']=True
    profile['filesystemAccess']='console'
    profile['timeoutSeconds']=0
    package_json['type']='module'
    updates={manifest:json.dumps(profile,indent=2)+'\n',package:json.dumps(package_json,indent=2)+'\n'}
    if fresh:
        # Keep the generated Inter font and its theme mapping; bake sizes from JSX.
        updates[app/'assets.config.js']="export default {fonts: {'Inter-Regular': {extraGlyphs: '—–'}}};\n"
    backup=app.parent/('nexus-backup-'+str(time.time_ns()))
    for dst in [d for _,d in targets]+list(updates):
        if dst.is_file():
            b=backup/dst.relative_to(app);b.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(dst,b)
    for src,dst in targets:
        dst.parent.mkdir(parents=True,exist_ok=True)
        tmp=dst.with_name(dst.name+'.nexus-install-tmp')
        shutil.copy2(src,tmp)
        tmp.replace(dst)
    for dst,content in updates.items():
        tmp=dst.with_name(dst.name+'.nexus-install-tmp')
        tmp.write_text(content,encoding='utf-8')
        tmp.replace(dst)
    if backup.exists():print('Backup:',backup)
    print('Installed NEXUS 2.8.11 in',app)
    if not args.skip_ps4:
        res=subprocess.run([sys.executable,str(app/'tools/nexus-configure-ps4.py'),'--app-dir',str(app)])
        if res.returncode:
            print('PS4 lookup not completed; existing source configuration is safe.')
            print('Retry:',sys.executable,app/'tools/nexus-configure-ps4.py')
    print('Start preview: cd',fw)
    print('source .venv/bin/activate')
    print('npm run dev -- --app-dir',app)

if __name__=='__main__':
    try:main()
    except (ValueError,OSError,subprocess.CalledProcessError) as e:
        print('NEXUS:',e,file=sys.stderr)
        sys.exit(1)
