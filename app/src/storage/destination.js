// Fixed user-requested download destinations. Only two actual mount roots
// are eligible; a missing mount is never created by this module.
export const DOWNLOAD_ROOTS = ['/mnt/ext1','/data'];
export function isDownloadRoot(root) {return DOWNLOAD_ROOTS.includes(root);}
export function normalizeDownloadFolder(value='') {
  if (value !== '') throw new Error('Choose one of the two homebrew destinations');
  return '';
}
export function displayDownloadPath(root, folder='') {
  normalizeDownloadFolder(folder);
  return isDownloadRoot(root) ? root+'/homebrew' : 'Choose destination';
}
export function downloadTargets(rt) {
  const mounted=rt.storage.listDrives();
  return DOWNLOAD_ROOTS.map(path=>{
    const d=mounted.find(d=>d.path===path);
    return {...(d||{}),path, destination:displayDownloadPath(path),
      usable:!!(d && d.usable), mounted:!!d};
  });
}
export function chooseDownloadDrive(rt, drive) {
  if (!drive || !isDownloadRoot(drive.path) || !downloadTargets(rt).some(d=>d.path===drive.path && d.usable))
    throw new Error('Drive is not available');
  const w=rt.storage.verifyWritable(drive.path,{force:true});
  if (!w.ok) throw new Error('Drive is not writable: '+(w.error||'unknown error'));
  rt.settings.set('downloadRoot',drive.path);
}
