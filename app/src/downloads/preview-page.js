// Download only the synthetic local page-test file into the desktop sandbox.
// Does not alter console drive configuration or permit arbitrary downloads.
import {pageTestPackage} from './page-test.js';
import {planPackage} from './packages.js';

export function queuePreviewPage(rt,{FileSystem,Platform},result){
  if(Platform?.OS!=='desktop')throw new Error('Preview test is available only on desktop');
  if(rt.catalog.isSyncing()||rt.downloads.isBusy())throw new Error('Wait for current network operation');
  const pkg=pageTestPackage(result);
  const plan=planPackage(pkg,'local-page',{demo:true});
  const root=FileSystem.dataDir;
  if(typeof root!=='string'||!root.startsWith('/')||root==='/'||root.split('/').includes('..'))throw new Error('App data folder unavailable');
  const dir=root+'/nexus/page-test';
  FileSystem.mkdir(dir,{recursive:true});
  const usage=FileSystem.diskUsage(root);
  if(!usage||!Number.isFinite(usage.free)||usage.free<Math.ceil(plan.total*1.1))throw new Error('Not enough preview storage');
  return rt.downloads.addBatch(plan,dir,root);
}
