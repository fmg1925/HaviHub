// What putting a modpack in left to say: the files that failed, and those
// CurseForge only hands out from its own page. For showInstallResult, or null
// when there is nothing (a list that didn't come counts as empty).
export function packLeftovers(r) {
  const blocked = (r && r.blocked) || [];
  const failed = (r && r.failed) || [];
  return blocked.length || failed.length ? { installed: [], skipped: [], blocked, failed } : null;
}
