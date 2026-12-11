"""Exercise any supplied PPTX with the same pipeline used by the web server."""
import argparse
from datetime import datetime,timezone
import json
from pathlib import Path
import sys
import time
import uuid
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from app.converter import inspect_pptx,build
from app.native import render_pptx

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--source',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    args.output.mkdir(exist_ok=True,parents=True)
    p={'id':uuid.uuid4().hex,'name':args.source.stem,'mode':'native','warning':'Object-preserving import. See compatibility report.','created':datetime.now(timezone.utc).isoformat(),**inspect_pptx(args.source)}
    start=time.monotonic()
    render_pptx(args.source,args.output,p,lambda n,total:print(f'Slide {n}/{total}',flush=True))
    (args.output/'project.json').write_text(json.dumps(p,ensure_ascii=False,indent=2),encoding='utf-8')
    issues=[{'slide':s['number'],**i} for s in p['slides'] for i in s.get('issues',[])]
    print(json.dumps({'seconds':round(time.monotonic()-start,2),'issues':issues,'media':{k:v for k,v in p['mediaReport'].items() if k!='files'},'animations':sum(s['animationCount'] for s in p['slides'])},ensure_ascii=True,indent=2),flush=True)
    result=build(p,args.output,{})
    print('BUILD',result,flush=True);print((result/'build-report.json').read_text(),flush=True)
