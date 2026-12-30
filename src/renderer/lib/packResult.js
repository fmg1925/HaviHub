// What putting a modpack in left to say: the files that failed, and those
// CurseForge only hands out from its own page. For showInstallResult, or null
// when there is nothing (a list that didn't come counts as empty).
export function packLeftovers(r) {
  const blocked = (r && r.blocked) || [];
  const failed = (r && r.failed) || [];
  if (!blocked.length && !failed.length) return null;
  // retry: the version to ask for again, when some of it may come (packupdate.js)
  return { installed: [], skipped: [], blocked, failed, ...(r.retry && r.id ? { retry: r.retry, id: r.id } : {}) };
}
