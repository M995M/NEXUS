// Catalog-only navigation shortcuts. No list/data mutation and no auto press.
export const CATALOG_TOP='nexus-catalog-category';
export const CATALOG_SORT='nexus-catalog-sort';
export const CATALOG_GRID='nexus-catalog-grid';
export function catalogNavigationAction(action,focus,hasGames) {
  if(typeof focus!=='function')return false;
  if(action==='l1') {
    // Category is disabled during sync; Sort is always focusable.
    return !!(focus(CATALOG_TOP)||focus(CATALOG_SORT));
  }
  if(action==='r1'&&hasGames) return !!focus(CATALOG_GRID);
  return false;
}
