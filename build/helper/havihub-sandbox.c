// havihub-sandbox.exe: runs the game (Java and its mods) in a Windows
// AppContainer, so a malicious mod can't read the person's files, Havi Hub's
// accounts or other launchers' data. The engine (Prism Launcher) starts it as
// its wrapper command:
//
//   havihub-sandbox.exe --policy <file> -- <java.exe> <java arguments...>
//
// The policy (written by Havi Hub, src/main/sandbox.js) is UTF-8, one
// "key<TAB>value" per line:
//   name <AppContainer name>   net 0|1   ro <folder>   rw <folder>   off <profile id>
//   mic <profile id> (a profile given the microphone: by the person, or a
//                     verified voice chat mod)
//   cam <profile id> (a profile the person gave the camera)
//   dialogs 1 (a mod's "save as" and "open" shown from outside, askWhere)
//   net 2 (servers and LAN, no web pages), netgames <profile id> (a profile
//   with that network of its own), proxy <port> <profile id> (Havi Hub's
//   proxy to Mojang and Microsoft for that profile, src/main/gamesproxy.js):
//   link <domain> (a web page such a game may open in the browser unasked, openLink)
//   such a game gets the network, Windows' firewall keeps it off the web's
//   ports (rules Havi Hub made for its AppContainer, app/winfirewall.js), and
//   Minecraft is told to use the proxy (relayStdin)
//
// "havihub-sandbox.exe --sids <name> <profile folder>...": each profile's
// AppContainer SID without web pages, one "<folder><TAB><SID>" line each
// (for those rules: a profile without web pages runs in an AppContainer of
// its own, "<name>.<16 hex digits>.NoWeb", so they don't hold the same
// profile with the whole network).
// Besides those folders the game gets its profile folder (INST_DIR) read-only,
// its game folder (INST_MC_DIR) read-write and its Java read-only.
//
// Each profile runs in an AppContainer of its own ("<name>.<16 hex digits>",
// from the profile folder's file ID, which stays when the folder is renamed),
// so a game reaches only its own profile, never another one. The folders
// every game may use (the policy's, and Java) are given to a capability that
// all of them hold ("<name>.Shared"). Access is an entry in each folder's
// permissions, inherited by everything inside; at every start, whatever was
// brought into them since the last one without inheriting it (moved in, a
// hard link, inheritance off) is made to inherit it (checked-2.txt keeps when
// each folder was last checked). A file of the game folder with more than one
// name (a hard link to Havi Hub's store of mods, shared with other profiles)
// is the exception: the game may read it, never change it, or it would change
// every profile's copy (see readOnlyShared). Folders that were given
// before and are no longer in the policy are taken back at the next start
// (listed in shared.txt, next to the policy); the AppContainers made are
// listed in containers.txt, for the uninstaller to remove (which also runs
// "havihub-sandbox.exe --forget --policy <file>": see forget()).
//
// The engine's standard input and output go to Java as they are, and the
// game ends with this program (job object). If the sandbox can't be made,
// the game is not started. From outside, this program also does for the game
// what Windows doesn't let it do inside: keep the mouse pointer in its window
// while playing (keepPointer), open the links and folders it asks for, in front
// of it (checkChild, watchLog, openInFront) and let it read what the person moves into its
// folder while it is open (watchArrivals).
//
// Build (from Linux or Windows): python -m ziglang cc -target x86_64-windows-gnu -Os -s
//   havihub-sandbox.c havihub-sandbox.rc -o havihub-sandbox.exe -luserenv -ladvapi32 -lshell32 -luser32 -lole32 -lshlwapi
//   -Wl,--subsystem,windows        (see scripts/build-helper.mjs)
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <shellapi.h>
#include <objbase.h>
#include <userenv.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <wchar.h>
#include <wctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>

// (the person's folders, said here: they come in no library of MinGW's)
static const KNOWNFOLDERID HH_DESKTOP = {0xB4BFCC3A, 0xDB2C, 0x424C, {0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41}};
static const KNOWNFOLDERID HH_DOCUMENTS = {0xFDD39AD0, 0x238F, 0x46AF, {0xAD, 0xB4, 0x6C, 0x85, 0x48, 0x03, 0x69, 0xC7}};
static const KNOWNFOLDERID HH_DOWNLOADS = {0x374DE290, 0x123F, 0x4565, {0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B}};
static const KNOWNFOLDERID HH_PICTURES = {0x33E28130, 0x4E1E, 0x4676, {0x83, 0x5A, 0x98, 0x39, 0x5C, 0x3B, 0xC3, 0xBB}};
static const KNOWNFOLDERID HH_VIDEOS = {0x18989B1D, 0x99B5, 0x455B, {0x84, 0x1C, 0xAB, 0x7C, 0x74, 0xE4, 0xDD, 0xFC}};
static const KNOWNFOLDERID HH_MUSIC = {0x4BD8D571, 0x6D19, 0x48D3, {0xBE, 0x97, 0x42, 0x22, 0x20, 0x08, 0x0E, 0x43}};
static const KNOWNFOLDERID HH_PROFILE = {0x5E6C858F, 0x0E22, 0x4760, {0x9A, 0xFE, 0xEA, 0x33, 0x17, 0xB6, 0x71, 0x73}};

#define MAX_PATHS 64
// profiles in each list of the policy: all of them have to fit (with a policy
// too big to be read, the game isn't started)
#define MAX_OFF 4096

typedef struct {
  wchar_t *path;
  BOOL write;
} Grant;

static Grant g_grants[MAX_PATHS];
static int g_grantCount;
static wchar_t *g_off[MAX_OFF];
static int g_offCount;
static wchar_t *g_mic[MAX_OFF];
static int g_micCount;
static wchar_t *g_cam[MAX_OFF];
static int g_camCount;
// profiles with a network of their own (Opciones del perfil): with it, without it
static wchar_t *g_netOn[MAX_OFF];
static int g_netOnCount;
static wchar_t *g_netOff[MAX_OFF];
static int g_netOffCount;
static wchar_t g_name[128] = L"HaviHub.GameSandbox";  // at most 40 characters
static BOOL g_net = TRUE;
// servers and LAN, no web pages: the general network ("net\t2"), and the
// profiles that have it of their own
static BOOL g_netGames = FALSE;
static wchar_t *g_netGamesIds[MAX_OFF];
static int g_netGamesCount;
// Havi Hub's proxy for each such profile: port, profile id
static int g_proxyPort[MAX_OFF];
static wchar_t *g_proxyId[MAX_OFF];
static int g_proxyCount;
// limits for the game's memory, processes and processor (policy "limits\t1")
static wchar_t *g_links[MAX_PATHS];
static int g_linkCount;
static BOOL g_limits = FALSE;

// Messages go to the engine's log (our standard error)
static void say(const wchar_t *fmt, ...) {
  wchar_t w[2048];
  va_list ap;
  va_start(ap, fmt);
  _vsnwprintf(w, 2046, fmt, ap);
  va_end(ap);
  w[2046] = 0;
  wcscat(w, L"\n");
  char u[6200];
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, u, sizeof(u), NULL, NULL);
  HANDLE err = GetStdHandle(STD_ERROR_HANDLE);
  DWORD wrote;
  if (n > 1 && err && err != INVALID_HANDLE_VALUE) WriteFile(err, u, (DWORD)(n - 1), &wrote, NULL);
}

static BOOL startsWithI(const wchar_t *s, const wchar_t *p) { return !_wcsnicmp(s, p, wcslen(p)); }

static wchar_t *dupw(const wchar_t *s, size_t n) {
  wchar_t *d = (wchar_t *)calloc(n + 1, sizeof(wchar_t));
  if (d) memcpy(d, s, n * sizeof(wchar_t));
  return d;
}

static void addGrant(const wchar_t *p, BOOL write) {
  if (!p || !*p || g_grantCount >= MAX_PATHS) return;
  g_grants[g_grantCount].path = dupw(p, wcslen(p));
  g_grants[g_grantCount].write = write;
  g_grantCount++;
}

// ---------------------------------------------------------------- limits
// The most Java may use, in MB, from its -Xmx (the last one counts, as for
// Java), or 0 when it has none
static unsigned long long heapMB(int argc, wchar_t **argv, int first) {
  unsigned long long mb = 0;
  for (int i = first; i < argc; i++) {
    const wchar_t *a = argv[i];
    if (wcsncmp(a, L"-Xmx", 4)) continue;
    wchar_t *end = NULL;
    unsigned long long n = wcstoull(a + 4, &end, 10);
    if (!end || end == a + 4) continue;
    if (*end == L'g' || *end == L'G') n *= 1024;
    else if (*end == L'k' || *end == L'K') n /= 1024;
    else if (*end == 0) n /= 1024 * 1024;
    else if (*end != L'm' && *end != L'M') continue;
    mb = n;
  }
  return mb;
}

// What the game may use at most, so that a mod gone wrong (or a miner) can't
// take the whole computer: memory (Java's heap and half again, plus 2 GB for
// the rest of Java, the mods' own and the graphics driver's; at most what
// the computer has), 256 programs at once, and all the processor but one
// core (on a computer with 3 or more). Past the memory, the game's request
// for more fails, as when the computer runs out.
static void limitJob(HANDLE job, JOBOBJECT_EXTENDED_LIMIT_INFORMATION *lim, int argc, wchar_t **argv, int first) {
  MEMORYSTATUSEX ms;
  ZeroMemory(&ms, sizeof(ms));
  ms.dwLength = sizeof(ms);
  unsigned long long totalMB = GlobalMemoryStatusEx(&ms) ? ms.ullTotalPhys / (1024 * 1024) : 0;
  unsigned long long heap = heapMB(argc, argv, first);
  unsigned long long mem = heap ? heap * 3 / 2 + 2048 : totalMB * 9 / 10;
  if (totalMB && mem > totalMB * 95 / 100) mem = totalMB * 95 / 100;
  if (mem >= 1024) {
    lim->BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_JOB_MEMORY;
    lim->JobMemoryLimit = (SIZE_T)(mem * 1024 * 1024);
  }
  lim->BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
  lim->BasicLimitInformation.ActiveProcessLimit = 256;
  DWORD cpus = GetActiveProcessorCount(ALL_PROCESSOR_GROUPS);
  unsigned long cpuPct = 0;
  if (cpus >= 3) {
    JOBOBJECT_CPU_RATE_CONTROL_INFORMATION rate;
    ZeroMemory(&rate, sizeof(rate));
    rate.ControlFlags = JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP;
    // in hundredths of a percent of the whole computer
    rate.CpuRate = (cpus - 1) * 10000 / cpus;
    if (SetInformationJobObject(job, JobObjectCpuRateControlInformation, &rate, sizeof(rate))) cpuPct = (cpus - 1) * 100;
  }
  if (cpuPct) say(L"Havi Hub: the game may use up to %llu MB of memory, 256 programs and %lu%% of the processor.", mem, cpuPct);
  else say(L"Havi Hub: the game may use up to %llu MB of memory and 256 programs.", mem);
}

// ---------------------------------------------------------------- policy
static BOOL g_dialogs;  // a mod's "save as" and "open" are Windows' own, from outside (askWhere)
static BOOL readPolicy(const wchar_t *file) {
  HANDLE h = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return FALSE;
  LARGE_INTEGER size;
  if (!GetFileSizeEx(h, &size) || size.QuadPart > 1024 * 1024) {
    CloseHandle(h);
    return FALSE;
  }
  char *buf = (char *)malloc((size_t)size.QuadPart + 1);
  DWORD got = 0;
  BOOL ok = buf && ReadFile(h, buf, (DWORD)size.QuadPart, &got, NULL);
  CloseHandle(h);
  if (!ok) return FALSE;
  buf[got] = 0;
  int wn = MultiByteToWideChar(CP_UTF8, 0, buf, (int)got, NULL, 0);
  wchar_t *w = (wchar_t *)calloc((size_t)wn + 1, sizeof(wchar_t));
  if (!w) return FALSE;
  MultiByteToWideChar(CP_UTF8, 0, buf, (int)got, w, wn);
  free(buf);
  for (wchar_t *line = w; line && *line;) {
    wchar_t *next = wcschr(line, L'\n');
    if (next) *next++ = 0;
    size_t len = wcslen(line);
    while (len && (line[len - 1] == L'\r' || line[len - 1] == L' ')) line[--len] = 0;
    wchar_t *tab = wcschr(line, L'\t');
    if (tab) {
      *tab = 0;
      const wchar_t *v = tab + 1;
      if (!wcscmp(line, L"name") && *v && wcslen(v) <= 40) wcscpy(g_name, v);
      else if (!wcscmp(line, L"net")) {
        g_net = (*v == L'1' || *v == L'2');
        g_netGames = (*v == L'2');
      } else if (!wcscmp(line, L"netgames") && g_netGamesCount < MAX_OFF) g_netGamesIds[g_netGamesCount++] = dupw(v, wcslen(v));
      else if (!wcscmp(line, L"proxy") && g_proxyCount < MAX_OFF) {
        wchar_t *end = NULL;
        long port = wcstol(v, &end, 10);
        if (end && *end == L'\t' && port > 0 && port < 65536) {
          g_proxyPort[g_proxyCount] = (int)port;
          g_proxyId[g_proxyCount++] = dupw(end + 1, wcslen(end + 1));
        }
      }
      else if (!wcscmp(line, L"link") && g_linkCount < MAX_PATHS) g_links[g_linkCount++] = dupw(v, wcslen(v));
      else if (!wcscmp(line, L"limits")) g_limits = (*v == L'1');
      else if (!wcscmp(line, L"dialogs")) g_dialogs = (*v == L'1');
      else if (!wcscmp(line, L"ro")) addGrant(v, FALSE);
      else if (!wcscmp(line, L"rw")) addGrant(v, TRUE);
      else if (!wcscmp(line, L"off") && g_offCount < MAX_OFF) g_off[g_offCount++] = dupw(v, wcslen(v));
      else if (!wcscmp(line, L"mic") && g_micCount < MAX_OFF) g_mic[g_micCount++] = dupw(v, wcslen(v));
      else if (!wcscmp(line, L"cam") && g_camCount < MAX_OFF) g_cam[g_camCount++] = dupw(v, wcslen(v));
      else if (!wcscmp(line, L"neton") && g_netOnCount < MAX_OFF) g_netOn[g_netOnCount++] = dupw(v, wcslen(v));
      else if (!wcscmp(line, L"netoff") && g_netOffCount < MAX_OFF) g_netOff[g_netOffCount++] = dupw(v, wcslen(v));
    }
    line = next;
  }
  return TRUE;
}

// ---------------------------------------------------------------- folders
static BOOL hasAce(PACL dacl, PSID sid, DWORD mask) {
  if (!dacl) return FALSE;
  for (DWORD i = 0; i < dacl->AceCount; i++) {
    ACE_HEADER *ace;
    if (!GetAce(dacl, i, (LPVOID *)&ace)) continue;
    if (ace->AceType != ACCESS_ALLOWED_ACE_TYPE) continue;
    ACCESS_ALLOWED_ACE *a = (ACCESS_ALLOWED_ACE *)ace;
    if (!EqualSid((PSID)&a->SidStart, sid)) continue;
    if (a->Mask != mask) continue;
    if (ace->AceFlags & INHERIT_ONLY_ACE) continue;
    return TRUE;
  }
  return FALSE;
}

// Gives an AppContainer or capability access to a folder (and everything in
// it) or a file, replacing what it had there (so a folder that went from
// read-write to read-only loses the writing).
// (What arrives in it later without inheriting it: sweep(), below.)
static BOOL grant(const wchar_t *p, PSID sid, BOOL write) {
  DWORD attrs = GetFileAttributesW(p);
  if (attrs == INVALID_FILE_ATTRIBUTES) return TRUE;  // not there: nothing to give
  BOOL dir = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
  DWORD mask = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
  if (write) mask |= FILE_GENERIC_WRITE | DELETE | FILE_DELETE_CHILD;
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  DWORD r = GetNamedSecurityInfoW(p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd);
  if (r != ERROR_SUCCESS) {
    say(L"Havi Hub sandbox: could not read the permissions of %ls (%lu)", p, r);
    return FALSE;
  }
  if (hasAce(dacl, sid, mask)) {
    LocalFree(sd);
    return TRUE;
  }
  // (no list at all lets everyone in: one with only this entry would close it
  // to the person, so everyone goes in it too)
  BYTE everyone[SECURITY_MAX_SID_SIZE];
  DWORD size = sizeof(everyone);
  BOOL open = !dacl && CreateWellKnownSid(WinWorldSid, NULL, everyone, &size);
  EXPLICIT_ACCESSW ea[2];
  ZeroMemory(ea, sizeof(ea));
  for (int i = 0; i < 2; i++) {
    ea[i].grfAccessPermissions = i ? FILE_ALL_ACCESS : mask;
    ea[i].grfAccessMode = SET_ACCESS;
    ea[i].grfInheritance = dir ? SUB_CONTAINERS_AND_OBJECTS_INHERIT : NO_INHERITANCE;
    ea[i].Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea[i].Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
    ea[i].Trustee.ptstrName = i ? (LPWSTR)everyone : (LPWSTR)sid;
  }
  PACL next = NULL;
  r = SetEntriesInAclW(open ? 2 : 1, ea, dacl, &next);
  if (r == ERROR_SUCCESS) r = SetNamedSecurityInfoW((LPWSTR)p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, next, NULL);
  if (next) LocalFree(next);
  LocalFree(sd);
  if (r != ERROR_SUCCESS) {
    say(L"Havi Hub sandbox: could not give the game access to %ls (%lu)", p, r);
    return FALSE;
  }
  return TRUE;
}

// Writes a folder's own permissions and nothing else. SetNamedSecurityInfo
// goes through everything inside the folder to pass on what is inherited, even
// when nothing new is: on the person's own folder (C:/Users/name) that is every
// file they have, minutes before the first game could start. `was` is the
// folder's descriptor as it was read: whether it inherits is kept as it was.
static void setHere(const wchar_t *dir, PSECURITY_DESCRIPTOR was, PACL dacl) {
  SECURITY_DESCRIPTOR sd;
  SECURITY_DESCRIPTOR_CONTROL control = 0;
  DWORD revision = 0;
  if (!GetSecurityDescriptorControl(was, &control, &revision)) return;
  if (!InitializeSecurityDescriptor(&sd, SECURITY_DESCRIPTOR_REVISION) || !SetSecurityDescriptorDacl(&sd, TRUE, dacl, FALSE)) return;
  SECURITY_DESCRIPTOR_CONTROL keep = control & (SE_DACL_PROTECTED | SE_DACL_AUTO_INHERITED);
  // (Windows only stores "auto inherited" when it is asked for along with it)
  if (keep & SE_DACL_AUTO_INHERITED) keep |= SE_DACL_AUTO_INHERIT_REQ;
  if (!SetSecurityDescriptorControl(&sd, SE_DACL_PROTECTED | SE_DACL_AUTO_INHERITED | SE_DACL_AUTO_INHERIT_REQ, keep)) return;
  SetFileSecurityW(dir, DACL_SECURITY_INFORMATION, &sd);
}

// Lets the game see the names in the folders on the way to one it was given
// (not what is in them): Java needs it to find a file's real path, which the
// game does with its own jar. Only adds, never narrows what is there.
#define LIST_ONLY (FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | SYNCHRONIZE)
static void listOnly(const wchar_t *dir, PSID sid) {
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  if (GetNamedSecurityInfoW(dir, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd) != ERROR_SUCCESS) return;
  // (no list at all lets everyone in: one with only this entry would close the folder)
  if (!dacl) {
    LocalFree(sd);
    return;
  }
  BOOL has = FALSE;
  for (DWORD i = 0; i < dacl->AceCount && !has; i++) {
    ACE_HEADER *ace;
    if (!GetAce(dacl, i, (LPVOID *)&ace) || ace->AceType != ACCESS_ALLOWED_ACE_TYPE || (ace->AceFlags & INHERIT_ONLY_ACE)) continue;
    ACCESS_ALLOWED_ACE *a = (ACCESS_ALLOWED_ACE *)ace;
    if (EqualSid((PSID)&a->SidStart, sid) && (a->Mask & LIST_ONLY) == LIST_ONLY) has = TRUE;
  }
  if (!has) {
    EXPLICIT_ACCESSW ea;
    ZeroMemory(&ea, sizeof(ea));
    ea.grfAccessPermissions = LIST_ONLY;
    ea.grfAccessMode = GRANT_ACCESS;
    ea.grfInheritance = NO_INHERITANCE;
    ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
    ea.Trustee.ptstrName = (LPWSTR)sid;
    PACL next = NULL;
    if (SetEntriesInAclW(1, &ea, dacl, &next) == ERROR_SUCCESS) setHere(dir, sd, next);
    if (next) LocalFree(next);
  }
  LocalFree(sd);
}

static void listParents(const wchar_t *p, PSID sid) {
  wchar_t dir[MAX_PATH * 4];
  _snwprintf(dir, MAX_PATH * 4 - 1, L"%ls", p);
  dir[MAX_PATH * 4 - 1] = 0;
  for (wchar_t *c = dir; *c; c++)
    if (*c == L'/') *c = L'\\';
  for (;;) {
    size_t n = wcslen(dir);
    while (n > 3 && dir[n - 1] == L'\\') dir[--n] = 0;
    wchar_t *slash = wcsrchr(dir, L'\\');
    if (!slash || slash - dir < 2) return;
    if (slash - dir == 2) slash[1] = 0;  // "C:\"
    else *slash = 0;
    listOnly(dir, sid);
    if (wcslen(dir) <= 3) return;
  }
}

// Takes back what grant() gave (everything inside loses it too). A folder
// that is gone has nothing to take back.
// Whether a folder is no longer there: not when its disk isn't connected now,
// or it can't be looked at (then it is tried again at the next start)
static BOOL isGone(const wchar_t *p) {
  if (GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES) return FALSE;
  DWORD e = GetLastError();
  if (e != ERROR_FILE_NOT_FOUND && e != ERROR_PATH_NOT_FOUND) return FALSE;
  wchar_t root[4] = {p[0], L':', L'\\', 0};
  return p[0] && p[1] == L':' && GetFileAttributesW(root) != INVALID_FILE_ATTRIBUTES;
}

static BOOL revoke(const wchar_t *p, PSID sid) {
  if (isGone(p)) return TRUE;
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  DWORD r = GetNamedSecurityInfoW(p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd);
  if (r != ERROR_SUCCESS) return FALSE;
  BOOL has = FALSE;
  for (DWORD i = 0; dacl && i < dacl->AceCount && !has; i++) {
    ACE_HEADER *ace;
    if (!GetAce(dacl, i, (LPVOID *)&ace) || ace->AceType != ACCESS_ALLOWED_ACE_TYPE || (ace->AceFlags & INHERITED_ACE)) continue;
    if (EqualSid((PSID)&((ACCESS_ALLOWED_ACE *)ace)->SidStart, sid)) has = TRUE;
  }
  if (!has) {
    LocalFree(sd);
    return TRUE;
  }
  EXPLICIT_ACCESSW ea;
  ZeroMemory(&ea, sizeof(ea));
  ea.grfAccessMode = REVOKE_ACCESS;
  ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
  ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
  ea.Trustee.ptstrName = (LPWSTR)sid;
  PACL next = NULL;
  r = SetEntriesInAclW(1, &ea, dacl, &next);
  if (r == ERROR_SUCCESS) r = SetNamedSecurityInfoW((LPWSTR)p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, next, NULL);
  if (next) LocalFree(next);
  LocalFree(sd);
  if (r != ERROR_SUCCESS) say(L"Havi Hub sandbox: could not take back the game's access to %ls (%lu)", p, r);
  return r == ERROR_SUCCESS;
}

// ---------------------------------------------------------------- lists
// A UTF-8 file of one line each (shared.txt, containers.txt), next to the policy
#define MAX_LINES 512
static int readLines(const wchar_t *file, wchar_t **out, int cap) {
  HANDLE h = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return 0;
  LARGE_INTEGER size;
  if (!GetFileSizeEx(h, &size) || size.QuadPart > 4 * 1024 * 1024) {
    CloseHandle(h);
    return 0;
  }
  char *buf = (char *)malloc((size_t)size.QuadPart + 1);
  DWORD got = 0;
  BOOL ok = buf && ReadFile(h, buf, (DWORD)size.QuadPart, &got, NULL);
  CloseHandle(h);
  if (!ok) {
    free(buf);
    return 0;
  }
  int wn = MultiByteToWideChar(CP_UTF8, 0, buf, (int)got, NULL, 0);
  wchar_t *w = (wchar_t *)calloc((size_t)wn + 1, sizeof(wchar_t));
  if (!w) {
    free(buf);
    return 0;
  }
  MultiByteToWideChar(CP_UTF8, 0, buf, (int)got, w, wn);
  free(buf);
  int n = 0;
  for (wchar_t *line = w; line && *line && n < cap;) {
    wchar_t *next = wcschr(line, L'\n');
    if (next) *next++ = 0;
    size_t len = wcslen(line);
    while (len && (line[len - 1] == L'\r' || line[len - 1] == L' ')) line[--len] = 0;
    if (len) out[n++] = line;
    line = next;
  }
  return n;
}

static BOOL writeLines(const wchar_t *file, wchar_t **lines, int n) {
  wchar_t tmp[MAX_PATH * 4];
  _snwprintf(tmp, MAX_PATH * 4 - 1, L"%ls.tmp", file);
  tmp[MAX_PATH * 4 - 1] = 0;
  HANDLE h = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return FALSE;
  BOOL ok = TRUE;
  for (int i = 0; i < n && ok; i++) {
    char buf[MAX_PATH * 12];
    int b = WideCharToMultiByte(CP_UTF8, 0, lines[i], -1, buf, (int)sizeof(buf) - 2, NULL, NULL);
    if (b <= 0) continue;
    buf[b - 1] = '\r';
    buf[b] = '\n';
    DWORD put = 0;
    ok = WriteFile(h, buf, (DWORD)b + 1, &put, NULL);
  }
  CloseHandle(h);
  return ok && MoveFileExW(tmp, file, MOVEFILE_REPLACE_EXISTING);
}

static BOOL listHas(wchar_t **lines, int n, const wchar_t *v) {
  for (int i = 0; i < n; i++)
    if (!_wcsicmp(lines[i], v)) return TRUE;
  return FALSE;
}

// A file next to the policy
static void besidePolicy(const wchar_t *policy, const wchar_t *name, wchar_t *out, size_t cap) {
  _snwprintf(out, cap - 1, L"%ls", policy);
  out[cap - 1] = 0;
  wchar_t *slash = wcsrchr(out, L'\\');
  wchar_t *fwd = wcsrchr(out, L'/');
  if (fwd > slash) slash = fwd;
  size_t at = slash ? (size_t)(slash - out) + 1 : 0;
  _snwprintf(out + at, cap - at - 1, L"%ls", name);
  out[cap - 1] = 0;
}

// ---------------------------------------------------------------- arrivals
// A folder's permission reaches what is inside it by inheritance, but a file
// that arrives without being made there keeps the permissions of where it
// came from: one moved in from another folder, a hard link to another
// launcher's file (what Havi Hub's import does to reuse the game's files),
// or one whose inheritance was turned off. The game would get "access
// denied" on it. So at every start each given folder is walked (names and
// times only, which is fast): whatever changed since the last walk (the
// change time moves with a move, a new link or new permissions; a folder
// moved in brings everything under it) is checked, and if it lacks the
// game's access it is made to inherit again from the folder it is in now.
// Nothing gets an access of its own: taking a folder back still takes back
// everything in it.

// sid has (at least) need on it
static BOOL aclAllows(PACL dacl, PSID sid, DWORD need) {
  if (!dacl) return FALSE;
  for (DWORD i = 0; i < dacl->AceCount; i++) {
    ACE_HEADER *ace;
    if (!GetAce(dacl, i, (LPVOID *)&ace) || ace->AceType != ACCESS_ALLOWED_ACE_TYPE || (ace->AceFlags & INHERIT_ONLY_ACE)) continue;
    ACCESS_ALLOWED_ACE *a = (ACCESS_ALLOWED_ACE *)ace;
    if (EqualSid((PSID)&a->SidStart, sid) && (a->Mask & need) == need) return TRUE;
  }
  return FALSE;
}

// Makes p inherit from the folder it is in (keeping its own entries), if
// sid lacks need on it. 1: it had it, 2: it has it now, 0: it still lacks it.
static int inheritAgain(const wchar_t *p, PSID sid, DWORD need) {
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  if (GetNamedSecurityInfoW(p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd) != ERROR_SUCCESS) return 0;
  if (aclAllows(dacl, sid, need)) {
    LocalFree(sd);
    return 1;
  }
  DWORD size = sizeof(ACL) + (dacl ? dacl->AclSize : 0);
  PACL own = (PACL)LocalAlloc(LPTR, size);
  BOOL ok = own && InitializeAcl(own, size, ACL_REVISION);
  for (DWORD i = 0; ok && dacl && i < dacl->AceCount; i++) {
    ACE_HEADER *ace;
    if (GetAce(dacl, i, (LPVOID *)&ace) && !(ace->AceFlags & INHERITED_ACE)) ok = AddAce(own, ACL_REVISION, MAXDWORD, ace, ace->AceSize);
  }
  LocalFree(sd);
  if (ok) ok = SetNamedSecurityInfoW((LPWSTR)p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | UNPROTECTED_DACL_SECURITY_INFORMATION, NULL, NULL, own, NULL) == ERROR_SUCCESS;
  if (own) LocalFree(own);
  if (!ok) {
    // its permissions can't be changed (another owner): a file is replaced
    // by a copy made here, which inherits like any new file
    DWORD attrs = GetFileAttributesW(p);
    if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))) return 0;
    size_t len = wcslen(p) + 16;
    wchar_t *tmp = (wchar_t *)calloc(len, sizeof(wchar_t));
    if (!tmp) return 0;
    _snwprintf(tmp, len - 1, L"%ls.hh-copy", p);
    ok = CopyFileW(p, tmp, FALSE) && MoveFileExW(tmp, p, MOVEFILE_REPLACE_EXISTING);
    if (!ok) DeleteFileW(tmp);
    free(tmp);
    if (!ok) return 0;
  }
  dacl = NULL;
  sd = NULL;
  if (GetNamedSecurityInfoW(p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd) != ERROR_SUCCESS) return 0;
  int r = aclAllows(dacl, sid, need) ? 2 : 0;
  LocalFree(sd);
  return r;
}

// An AppContainer's or a capability's SID (S-1-15-2-…, S-1-15-3-…)
static BOOL isAppSid(PSID s) {
  static const BYTE app[6] = {0, 0, 0, 0, 0, 15};  // SECURITY_APP_PACKAGE_AUTHORITY
  if (!s || !IsValidSid(s)) return FALSE;
  PSID_IDENTIFIER_AUTHORITY a = GetSidIdentifierAuthority(s);
  return a && memcmp(a->Value, app, 6) == 0;
}

// How many names (hard links) a file has; 1 when it can't be told
static DWORD linkCount(const wchar_t *p) {
  HANDLE h = CreateFileW(p, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  if (h == INVALID_HANDLE_VALUE) return 1;
  BY_HANDLE_FILE_INFORMATION fi;
  DWORD n = GetFileInformationByHandle(h, &fi) ? fi.nNumberOfLinks : 1;
  CloseHandle(h);
  return n;
}

#define SHARED_RO (FILE_GENERIC_READ | FILE_GENERIC_EXECUTE)
#define ANY_WRITE (FILE_WRITE_DATA | FILE_APPEND_DATA | FILE_WRITE_EA | FILE_WRITE_ATTRIBUTES | DELETE | WRITE_DAC | WRITE_OWNER | GENERIC_WRITE | GENERIC_ALL)

// A file shared with other profiles (a hard link to Havi Hub's store): the
// game reads it and can't change it. Its permissions become its own (not
// inherited from the folder, which lets the game write), the same entries
// as now, without the writing of any AppContainer or capability, and with
// sid's reading. 1: it was so already, 2: it is so now, 0: it couldn't be.
static int readOnlyShared(const wchar_t *p, PSID sid) {
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  if (GetNamedSecurityInfoW(p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd) != ERROR_SUCCESS) return 0;
  SECURITY_DESCRIPTOR_CONTROL ctl = 0;
  DWORD rev = 0;
  BOOL done = GetSecurityDescriptorControl(sd, &ctl, &rev) && (ctl & SE_DACL_PROTECTED);
  BOOL reads = FALSE;
  for (DWORD i = 0; dacl && i < dacl->AceCount; i++) {
    ACE_HEADER *ace;
    if (!GetAce(dacl, i, (LPVOID *)&ace)) continue;
    // (with conditions, or for an object: nothing here makes those, and a game
    // can leave one in its folder that new files would take)
    if (ace->AceType != ACCESS_ALLOWED_ACE_TYPE) {
      if (ace->AceType != ACCESS_DENIED_ACE_TYPE) done = FALSE;
      continue;
    }
    ACCESS_ALLOWED_ACE *a = (ACCESS_ALLOWED_ACE *)ace;
    PSID who = (PSID)&a->SidStart;
    if (isAppSid(who) && (a->Mask & ANY_WRITE)) done = FALSE;
    if (EqualSid(who, sid) && (a->Mask & SHARED_RO) == SHARED_RO) reads = TRUE;
  }
  if (done && reads) {
    LocalFree(sd);
    return 1;
  }
  DWORD size = sizeof(ACL) + (dacl ? dacl->AclSize : 0) + sizeof(ACCESS_ALLOWED_ACE) + GetLengthSid(sid);
  PACL own = (PACL)LocalAlloc(LPTR, size);
  BOOL ok = own && InitializeAcl(own, size, ACL_REVISION);
  for (DWORD i = 0; ok && dacl && i < dacl->AceCount; i++) {
    ACE_HEADER *ace;
    if (!GetAce(dacl, i, (LPVOID *)&ace) || (ace->AceType != ACCESS_ALLOWED_ACE_TYPE && ace->AceType != ACCESS_DENIED_ACE_TYPE)) continue;
    BYTE *copy = (BYTE *)malloc(ace->AceSize);
    if (!copy) {
      ok = FALSE;
      break;
    }
    memcpy(copy, ace, ace->AceSize);
    ACE_HEADER *h = (ACE_HEADER *)copy;
    h->AceFlags &= (BYTE)~INHERITED_ACE;
    BOOL keep = TRUE;
    if (h->AceType == ACCESS_ALLOWED_ACE_TYPE) {
      ACCESS_ALLOWED_ACE *a = (ACCESS_ALLOWED_ACE *)copy;
      PSID who = (PSID)&a->SidStart;
      if (EqualSid(who, sid)) keep = FALSE;  // added again below, reading only
      else if (isAppSid(who)) {
        a->Mask &= SHARED_RO;
        keep = a->Mask != 0;
      }
    }
    if (keep) ok = AddAce(own, ACL_REVISION, MAXDWORD, copy, h->AceSize);
    free(copy);
  }
  if (ok) ok = AddAccessAllowedAce(own, ACL_REVISION, SHARED_RO, sid);
  LocalFree(sd);
  if (ok) ok = SetNamedSecurityInfoW((LPWSTR)p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, NULL, NULL, own, NULL) == ERROR_SUCCESS;
  if (own) LocalFree(own);
  return ok ? 2 : 0;
}

// A path as Windows takes the long ones (past 260 characters: \\?\C:\…), which
// Java makes and mods' packs bring. Shorter ones stay as they are. Its to free.
static wchar_t *longPath(wchar_t *p) {
  size_t n = wcslen(p);
  if (n < MAX_PATH - 12 || p[0] == L'\\' || p[1] != L':') return p;
  wchar_t *l = (wchar_t *)calloc(n + 5, sizeof(wchar_t));
  if (!l) return p;
  wcscpy(l, L"\\\\?\\");
  wcscpy(l + 4, p);
  for (wchar_t *c = l; *c; c++)
    if (*c == L'/') *c = L'\\';
  free(p);
  return l;
}

typedef struct {
  PSID sid;
  DWORD need;
  ULONGLONG since;        // what changed after this is checked (0: everything)
  const wchar_t *skip;    // a folder inside with a walk of its own
  int fixed, missing;
} Sweep;

static void sweepDir(const wchar_t *dir, Sweep *w, BOOL all, int depth) {
  if (depth > 64) return;
  HANDLE h = CreateFileW(dir, FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
  if (h == INVALID_HANDLE_VALUE) return;
  static BYTE buf[64 * 1024];
  FILE_INFO_BY_HANDLE_CLASS cls = FileFullDirectoryRestartInfo;
  // the folders inside are walked after this one is read
  wchar_t **subs = NULL;
  BOOL *subAll = NULL;
  int nsub = 0, cap = 0;
  while (GetFileInformationByHandleEx(h, cls, buf, sizeof(buf))) {
    cls = FileFullDirectoryInfo;
    for (FILE_FULL_DIR_INFO *e = (FILE_FULL_DIR_INFO *)buf;;) {
      size_t n = e->FileNameLength / sizeof(wchar_t);
      BOOL dot = (n == 1 && e->FileName[0] == L'.') || (n == 2 && e->FileName[0] == L'.' && e->FileName[1] == L'.');
      if (!dot) {
        size_t dl = wcslen(dir);
        wchar_t *full = (wchar_t *)calloc(dl + n + 2, sizeof(wchar_t));
        if (full) {
          memcpy(full, dir, dl * sizeof(wchar_t));
          if (dl && full[dl - 1] != L'\\') full[dl++] = L'\\';
          memcpy(full + dl, e->FileName, n * sizeof(wchar_t));
          BOOL skipped = w->skip && !_wcsicmp(full, w->skip);
          full = longPath(full);
          BOOL isDir = (e->FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
          BOOL link = (e->FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
          BOOL fresh = all || (ULONGLONG)e->ChangeTime.QuadPart > w->since || (ULONGLONG)e->CreationTime.QuadPart > w->since;
          if (!skipped && fresh) {
            // a file with other names (shared with other profiles): read-only
            BOOL shared = !isDir && !link && (w->need & FILE_WRITE_DATA) && linkCount(full) > 1;
            int r = shared ? readOnlyShared(full, w->sid) : inheritAgain(full, w->sid, w->need);
            if (r == 2) w->fixed++;
            else if (r == 0) w->missing++;
          }
          if (isDir && !link && !skipped) {
            if (nsub == cap) {
              cap = cap ? cap * 2 : 32;
              subs = (wchar_t **)realloc(subs, cap * sizeof(wchar_t *));
              subAll = (BOOL *)realloc(subAll, cap * sizeof(BOOL));
            }
            if (subs && subAll) {
              subs[nsub] = full;
              subAll[nsub++] = fresh;
              full = NULL;
            }
          }
          free(full);
        }
      }
      if (!e->NextEntryOffset) break;
      e = (FILE_FULL_DIR_INFO *)((BYTE *)e + e->NextEntryOffset);
    }
  }
  CloseHandle(h);
  for (int i = 0; i < nsub; i++) {
    sweepDir(subs[i], w, subAll[i], depth + 1);
    free(subs[i]);
  }
  free(subs);
  free(subAll);
}

// checked-2.txt, next to the policy: "<time>\t<who>\t<ro|rw>\t<folder>", when
// each folder was last walked for whom (a container, or the shared capability).
// (A new name: the old checked.txt is from before shared files were made
// read-only, so every folder is walked whole once more.)
static wchar_t *g_checked[MAX_LINES + 1];
static int g_checkedCount;
static wchar_t g_checkedFile[MAX_PATH * 4];

static ULONGLONG checkedSince(const wchar_t *key) {
  size_t kl = wcslen(key);
  for (int i = 0; i < g_checkedCount; i++) {
    wchar_t *tab = wcschr(g_checked[i], L'\t');
    if (tab && !_wcsicmp(tab + 1, key) && wcslen(tab + 1) == kl) return _wcstoui64(g_checked[i], NULL, 10);
  }
  return 0;
}

static void checkedNow(const wchar_t *key, ULONGLONG t) {
  size_t len = wcslen(key) + 32;
  wchar_t *line = (wchar_t *)calloc(len, sizeof(wchar_t));
  if (!line) return;
  _snwprintf(line, len - 1, L"%llu\t%ls", t, key);
  for (int i = 0; i < g_checkedCount; i++) {
    wchar_t *tab = wcschr(g_checked[i], L'\t');
    if (tab && !_wcsicmp(tab + 1, key)) {
      g_checked[i] = line;
      return;
    }
  }
  if (g_checkedCount < MAX_LINES) g_checked[g_checkedCount++] = line;
}

// Walks a given folder for whom (its name in checked.txt) and remembers when
static void sweep(const wchar_t *path, PSID sid, const wchar_t *who, BOOL write, const wchar_t *skip) {
  DWORD attrs = GetFileAttributesW(path);
  if (attrs == INVALID_FILE_ATTRIBUTES || !(attrs & FILE_ATTRIBUTE_DIRECTORY)) return;
  wchar_t key[MAX_PATH * 4 + 80];
  _snwprintf(key, MAX_PATH * 4 + 79, L"%ls\t%ls\t%ls", who, write ? L"rw" : L"ro", path);
  key[MAX_PATH * 4 + 79] = 0;
  FILETIME ft;
  GetSystemTimeAsFileTime(&ft);
  ULONGLONG started = ((ULONGLONG)ft.dwHighDateTime << 32) | ft.dwLowDateTime;
  Sweep w;
  ZeroMemory(&w, sizeof(w));
  w.sid = sid;
  w.need = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
  if (write) w.need |= FILE_GENERIC_WRITE | DELETE;
  w.since = checkedSince(key);
  w.skip = skip;
  sweepDir(path, &w, FALSE, 0);
  if (w.fixed) say(L"Havi Hub sandbox: gave the game access to %d file(s) brought into %ls from elsewhere", w.fixed, path);
  if (w.missing) say(L"Havi Hub sandbox: %d file(s) in %ls could not be given to the game", w.missing, path);
  // what could not be fixed is tried again next time
  if (!w.missing) checkedNow(key, started);
}

// ---------------------------------------------------------------- identities
// The SID of a capability named by us, held by every game: the folders all
// games may use are given to it (DeriveCapabilitySidsFromName, Windows 10)
typedef BOOL(WINAPI *DeriveCapsFn)(LPCWSTR, PSID **, DWORD *, PSID **, DWORD *);
static PSID sharedCapability(const wchar_t *name) {
  const wchar_t *dlls[] = {L"kernelbase.dll", L"advapi32.dll"};
  DeriveCapsFn derive = NULL;
  for (int i = 0; i < 2 && !derive; i++) {
    HMODULE m = GetModuleHandleW(dlls[i]);
    if (!m) m = LoadLibraryW(dlls[i]);
    if (m) derive = (DeriveCapsFn)(void *)GetProcAddress(m, "DeriveCapabilitySidsFromName");
  }
  if (!derive) return NULL;
  PSID *groups = NULL, *caps = NULL;
  DWORD groupCount = 0, capCount = 0;
  if (!derive(name, &groups, &groupCount, &caps, &capCount)) return NULL;
  PSID out = NULL;
  if (capCount && caps[0]) {
    DWORD len = GetLengthSid(caps[0]);
    out = malloc(len);
    if (out && !CopySid(len, out, caps[0])) {
      free(out);
      out = NULL;
    }
  }
  for (DWORD i = 0; i < groupCount; i++) LocalFree(groups[i]);
  for (DWORD i = 0; i < capCount; i++) LocalFree(caps[i]);
  LocalFree(groups);
  LocalFree(caps);
  return out;
}

// The AppContainer of a profile: from the file ID of its folder (kept when
// the folder is renamed; a new folder with an old name gets a new one), or
// from its path if the file system has no IDs. Without web pages ("net 2"),
// another one: the firewall's rules that keep it off the web go with that
// AppContainer's SID, so the same profile with the whole network is not
// held by them
static void containerName(const wchar_t *instDir, BOOL noWeb, wchar_t *out, size_t cap) {
  unsigned long long h = 1469598103934665603ULL;
#define MIX(b) (h = (h ^ (unsigned char)(b)) * 1099511628211ULL)
  HANDLE f = CreateFileW(instDir, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
  BY_HANDLE_FILE_INFORMATION info;
  if (f != INVALID_HANDLE_VALUE && GetFileInformationByHandle(f, &info)) {
    DWORD v[3] = {info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow};
    for (int i = 0; i < 3; i++)
      for (int b = 0; b < 4; b++) MIX(v[i] >> (b * 8));
  } else {
    for (const wchar_t *c = instDir; *c; c++) {
      wchar_t l = towlower(*c == L'/' ? L'\\' : *c);
      MIX(l & 0xff);
      MIX(l >> 8);
    }
  }
#undef MIX
  if (f != INVALID_HANDLE_VALUE) CloseHandle(f);
  _snwprintf(out, cap - 1, noWeb ? L"%ls.%016llx.NoWeb" : L"%ls.%016llx", g_name, h);
  out[cap - 1] = 0;
}

// The Java home of a java.exe / javaw.exe path ("...\bin\javaw.exe" -> "..."), or 0
static BOOL javaHome(const wchar_t *exe, wchar_t *out, size_t cap) {
  size_t n = wcslen(exe);
  if (n >= cap) return FALSE;
  wcscpy(out, exe);
  for (wchar_t *c = out; *c; c++)
    if (*c == L'/') *c = L'\\';
  const wchar_t *base = wcsrchr(out, L'\\');
  if (!base) return FALSE;
  if (_wcsicmp(base + 1, L"java.exe") && _wcsicmp(base + 1, L"javaw.exe") && _wcsicmp(base + 1, L"java") && _wcsicmp(base + 1, L"javaw")) return FALSE;
  out[base - out] = 0;  // ...\bin
  wchar_t *bin = wcsrchr(out, L'\\');
  if (!bin || _wcsicmp(bin + 1, L"bin")) return FALSE;
  *bin = 0;
  return out[0] != 0;
}

// ---------------------------------------------------------------- command line
// One argument quoted as the C runtime parses it back
static void appendArg(wchar_t *cmd, size_t cap, const wchar_t *arg) {
  size_t len = wcslen(cmd);
  if (len && len + 1 < cap) cmd[len++] = L' ';
  BOOL quote = !*arg || wcspbrk(arg, L" \t\n\v\"") != NULL;
  if (!quote) {
    for (const wchar_t *s = arg; *s && len + 1 < cap; s++) cmd[len++] = *s;
    cmd[len] = 0;
    return;
  }
  if (len + 1 < cap) cmd[len++] = L'"';
  for (const wchar_t *s = arg;; s++) {
    size_t slashes = 0;
    while (*s == L'\\') {
      s++;
      slashes++;
    }
    if (!*s) {
      for (size_t i = 0; i < slashes * 2 && len + 1 < cap; i++) cmd[len++] = L'\\';
      break;
    }
    if (*s == L'"') {
      for (size_t i = 0; i < slashes * 2 + 1 && len + 1 < cap; i++) cmd[len++] = L'\\';
    } else {
      for (size_t i = 0; i < slashes && len + 1 < cap; i++) cmd[len++] = L'\\';
    }
    if (len + 1 < cap) cmd[len++] = *s;
  }
  if (len + 1 < cap) cmd[len++] = L'"';
  cmd[len] = 0;
}

// ---------------------------------------------------------------- environment
// The person's keys and passwords for other services, which programs keep in
// the environment (GITHUB_TOKEN, AWS_SECRET_ACCESS_KEY…): not for the game.
// The same as on Linux (src/main/sandbox.js SECRET_AWK)
static BOOL isSecret(const wchar_t *entry) {
  const wchar_t *eq = wcschr(entry + 1, L'=');
  wchar_t *u = eq ? dupw(entry, (size_t)(eq - entry)) : NULL;
  if (!u) return FALSE;
  CharUpperBuffW(u, (DWORD)wcslen(u));
  static const wchar_t *HAS[] = {L"TOKEN", L"SECRET", L"PASSW", L"APIKEY", L"API_KEY", L"ACCESSKEY", L"ACCESS_KEY", L"PRIVATEKEY", L"PRIVATE_KEY", L"CREDENTIAL", L"_AUTH_"};
  static const wchar_t *BEGINS[] = {L"AWS_", L"AZURE_", L"GOOGLE_APPLICATION", L"GITHUB_", L"GH_", L"GITLAB_", L"NPM_", L"OPENAI", L"HF_", L"HUGGING", L"BW_SESSION", L"OP_SESSION", L"VAULT_", L"DOCKER_", L"SSH_", L"GPG_", L"HAVIHUB_"};
  size_t n = wcslen(u);
  BOOL yes = !wcscmp(u, L"KUBECONFIG") || !wcscmp(u, L"GNUPGHOME") || (n >= 5 && !wcscmp(u + n - 5, L"_AUTH"));
  for (size_t i = 0; i < sizeof(HAS) / sizeof(HAS[0]); i++) yes = yes || wcsstr(u, HAS[i]);
  for (size_t i = 0; i < sizeof(BEGINS) / sizeof(BEGINS[0]); i++) yes = yes || startsWithI(u, BEGINS[i]);
  free(u);
  return yes;
}

// Our environment, with the temporary and app data folders moved to ones the
// AppContainer can write (the person's own are closed to it). LOCALAPPDATA
// stays: Windows finds an AppContainer's own temporary folder from it.
static wchar_t *makeEnv(const wchar_t *acFolder) {
  wchar_t *cur = GetEnvironmentStringsW();
  size_t total = 0;
  for (wchar_t *e = cur; *e; e += wcslen(e) + 1) total += wcslen(e) + 1;
  size_t cap = total + 3 * (wcslen(acFolder) + 64) + 1;
  wchar_t *env = (wchar_t *)calloc(cap, sizeof(wchar_t));
  if (!env) return NULL;
  wchar_t *o = env;
  static const wchar_t *moved[] = {L"TMP=", L"TEMP=", L"APPDATA="};
  for (wchar_t *e = cur; *e; e += wcslen(e) + 1) {
    BOOL skip = isSecret(e);
    for (int i = 0; i < 3; i++)
      if (!_wcsnicmp(e, moved[i], wcslen(moved[i]))) skip = TRUE;
    if (skip) continue;
    wcscpy(o, e);
    o += wcslen(e) + 1;
  }
  FreeEnvironmentStringsW(cur);
  const wchar_t *sub[] = {L"Temp", L"Temp", L"Roaming"};
  for (int i = 0; i < 3; i++) {
    wchar_t dir[MAX_PATH * 2];
    _snwprintf(dir, MAX_PATH * 2 - 1, L"%ls\\%ls", acFolder, sub[i]);
    dir[MAX_PATH * 2 - 1] = 0;
    CreateDirectoryW(dir, NULL);
    _snwprintf(o, MAX_PATH * 2 + 32, L"%ls%ls", moved[i], dir);
    o += wcslen(o) + 1;
  }
  *o = 0;
  return env;
}

static wchar_t *envCopy(const wchar_t *name) {
  DWORD n = GetEnvironmentVariableW(name, NULL, 0);
  if (!n) return NULL;
  wchar_t *v = (wchar_t *)calloc(n + 1, sizeof(wchar_t));
  if (v) GetEnvironmentVariableW(name, v, n + 1);
  return v;
}

// ---------------------------------------------------------------- the mouse
// Windows doesn't let an AppContainer confine or move the mouse pointer
// (ClipCursor and SetCursorPos answer "access denied" inside it). While
// playing, the game hides the pointer and keeps it in the middle of its
// window: without that, the pointer wanders off the window (to another
// screen, to a corner) while the camera turns, and in a menu it is not on the
// game, or clicks reach whatever is under it. So this program, outside the
// sandbox, does it for the game: while a window of the game is in front and
// the game hides the pointer, the pointer stays inside that window, in its
// middle; as soon as it shows it again (menus, inventory) it is let go.
static DWORD g_gamePid;
static volatile LONG g_gameDone;

// The game hides the pointer when it takes the mouse to play. Since 26.4 it
// also hides it in a menu used with the keyboard, until the mouse moves a
// little: put back in the middle every time, it would never get to. (Those
// games draw through SDL, and have windows of its own.) So there the pointer is
// first only kept in the window; one that went far and is still hidden is
// that of a game being played.
#define FAR_AWAY 64     // pixels: more than the game waits for in its menus
#define STILL_HIDDEN 150 // ms, after that
enum { POINTER_FREE, POINTER_INSIDE, POINTER_MIDDLE };
typedef struct {
  BOOL hidden, playing;
  POINT from;
  ULONGLONG since;
} Pointer;

static int pointerNow(Pointer *p, BOOL sdl, BOOL hidden, POINT at, ULONGLONG now) {
  if (!hidden) {
    ZeroMemory(p, sizeof(*p));
    return POINTER_FREE;
  }
  if (!sdl) return POINTER_MIDDLE;
  if (!p->hidden) {
    ZeroMemory(p, sizeof(*p));
    p->hidden = TRUE;
    p->from = at;
  }
  if (!p->playing) {
    if (!p->since && (labs(at.x - p->from.x) > FAR_AWAY || labs(at.y - p->from.y) > FAR_AWAY)) p->since = now;
    if (p->since && now - p->since >= STILL_HIDDEN) p->playing = TRUE;
  }
  return p->playing ? POINTER_MIDDLE : POINTER_INSIDE;
}

static BOOL gameWindowInFront(HWND *out) {
  HWND fg = GetForegroundWindow();
  DWORD pid = 0;
  if (!fg || !GetWindowThreadProcessId(fg, &pid) || pid != g_gamePid || IsIconic(fg)) return FALSE;
  *out = fg;
  return TRUE;
}

typedef BOOL(WINAPI *SetThreadDpiFn)(void *);
static DWORD WINAPI keepPointer(LPVOID unused) {
  (void)unused;
  // the same pixels as the game's window, on every screen
  HMODULE u = GetModuleHandleW(L"user32.dll");
  SetThreadDpiFn setDpi = u ? (SetThreadDpiFn)(void *)GetProcAddress(u, "SetThreadDpiAwarenessContext") : NULL;
  if (setDpi) setDpi((void *)(INT_PTR)-4);  // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
  HANDLE timer = CreateWaitableTimerExW(NULL, NULL, 0x00000002 /* CREATE_WAITABLE_TIMER_HIGH_RESOLUTION */, TIMER_ALL_ACCESS);
  BOOL clipped = FALSE;
  Pointer pointer;
  ZeroMemory(&pointer, sizeof(pointer));
  while (!g_gameDone) {
    HWND w;
    BOOL hold = FALSE;
    int how = POINTER_FREE;
    RECT r;
    if (gameWindowInFront(&w)) {
      CURSORINFO ci;
      ZeroMemory(&ci, sizeof(ci));
      ci.cbSize = sizeof(ci);
      POINT tl = {0, 0};
      if (GetCursorInfo(&ci) && (!(ci.flags & CURSOR_SHOWING) || !ci.hCursor) && GetClientRect(w, &r) && r.right > r.left && r.bottom > r.top && ClientToScreen(w, &tl)) {
        OffsetRect(&r, tl.x, tl.y);
        hold = PtInRect(&r, ci.ptScreenPos) || clipped;
        wchar_t cls[8] = L"";
        GetClassNameW(w, cls, 8);
        if (hold) how = pointerNow(&pointer, !wcsncmp(cls, L"SDL", 3), TRUE, ci.ptScreenPos, GetTickCount64());
      }
    }
    if (!hold) pointerNow(&pointer, FALSE, FALSE, (POINT){0, 0}, 0);
    if (hold) {
      ClipCursor(&r);
      clipped = TRUE;
      POINT mid = {r.left + (r.right - r.left) / 2, r.top + (r.bottom - r.top) / 2};
      POINT now;
      if (how == POINTER_MIDDLE && GetCursorPos(&now) && (now.x != mid.x || now.y != mid.y)) SetCursorPos(mid.x, mid.y);
    } else if (clipped) {
      ClipCursor(NULL);
      clipped = FALSE;
    }
    if (timer) {
      LARGE_INTEGER due;
      due.QuadPart = hold ? -20000 : -100000;  // 2 ms while playing, 10 ms otherwise
      if (SetWaitableTimer(timer, &due, 0, NULL, NULL, FALSE)) WaitForSingleObject(timer, INFINITE);
      else Sleep(hold ? 1 : 10);
    } else {
      Sleep(hold ? 1 : 10);
    }
  }
  if (clipped) ClipCursor(NULL);
  if (timer) CloseHandle(timer);
  return 0;
}

// ---------------------------------------------------------------- "save as"
// A mod's "save as" (Flashback, Axiom…) is Windows' own dialog, and works in
// the sandbox: it saves in the game's folder. But it begins by looking at the
// person's desktop, which the game can't see, and Windows puts a question over
// it: "Desktop: you don't have permission to access this folder. [Continue]
// [Cancel]". Continue asks for an administrator, for nothing. So that one, and
// no other, is answered with Cancel, and the dialog goes on where the mod said.
#define JUST_OPENED 5000  // ms: later, it is a folder the person chose

// the name Windows shows for one of the person's folders, in their language
static BOOL ownFolderName(const wchar_t *title) {
  const KNOWNFOLDERID *ids[] = {&HH_DESKTOP, &HH_DOCUMENTS, &HH_DOWNLOADS, &HH_PICTURES, &HH_VIDEOS, &HH_MUSIC, &HH_PROFILE};
  for (size_t i = 0; *title && i < sizeof(ids) / sizeof(ids[0]); i++) {
    PWSTR p = NULL;
    SHFILEINFOW fi;
    ZeroMemory(&fi, sizeof(fi));
    BOOL same = FALSE;
    if (SUCCEEDED(SHGetKnownFolderPath(ids[i], KF_FLAG_DONT_VERIFY, NULL, &p))) {
      // (the name on the disk, or the one it is shown with: Escritorio)
      const wchar_t *leaf = wcsrchr(p, L'\\');
      same = (leaf && !_wcsicmp(leaf + 1, title)) || (SHGetFileInfoW(p, 0, &fi, sizeof(fi), SHGFI_DISPLAYNAME) && !_wcsicmp(fi.szDisplayName, title));
    }
    if (p) CoTaskMemFree(p);
    if (same) return TRUE;
  }
  return FALSE;
}

typedef struct {
  HWND file, over;
} Dialogs;
static volatile HWND g_inPlaceOf;  // the game's dialog in whose place ours is (hidden)
// The game's dialog is on the screen before it can be told what it is for: it is
// see-through from the moment it is found until it is known whose turn it is
static volatile HWND g_veiled;
#define VEIL_MS 900
static void veil(HWND h) {
  SetWindowLongPtrW(h, GWL_EXSTYLE, GetWindowLongPtrW(h, GWL_EXSTYLE) | WS_EX_LAYERED);
  if (SetLayeredWindowAttributes(h, 0, 0, LWA_ALPHA)) g_veiled = h;
}
static void unveil(void) {
  HWND h = g_veiled;
  g_veiled = NULL;
  if (h && IsWindow(h)) SetLayeredWindowAttributes(h, 0, 255, LWA_ALPHA);
}
static BOOL askOutside(HWND file);
static BOOL CALLBACK findDialogs(HWND h, LPARAM lp) {
  Dialogs *d = (Dialogs *)lp;
  DWORD pid = 0;
  wchar_t cls[16] = L"";
  GetWindowThreadProcessId(h, &pid);
  if (pid != g_gamePid || !(IsWindowVisible(h) || h == g_inPlaceOf) || !GetClassNameW(h, cls, 16) || wcscmp(cls, L"#32770")) return TRUE;
  if (FindWindowExW(h, NULL, L"DUIViewWndClassName", NULL)) d->file = h;
  else if (GetWindow(h, GW_OWNER)) d->over = h;
  return TRUE;
}

static DWORD WINAPI watchDialogs(LPVOID unused) {
  (void)unused;
  HWND file = NULL, told = NULL, handed = NULL;
  ULONGLONG since = 0;
  CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  while (!g_gameDone) {
    Dialogs d = {NULL, NULL};
    EnumWindows(findDialogs, (LPARAM)&d);
    if (d.file != file) {
      file = d.file;
      since = GetTickCount64();
      handed = NULL;
      unveil();  // (another one of the game's in its place: the first stays there to be seen)
      if (file && g_dialogs && !g_inPlaceOf) veil(file);
    }
    // (its boxes are there a moment after it: looked for again for a while)
    if (file && g_dialogs && handed != file && !g_inPlaceOf && GetTickCount64() - since < JUST_OPENED && askOutside(file)) handed = file;
    // (one that stays the game's own: a folder to choose, or a kind that isn't known)
    if (file && g_veiled == file && g_inPlaceOf != file && (handed == file || GetTickCount64() - since > VEIL_MS)) unveil();
    wchar_t title[MAX_PATH] = L"";
    if (file && d.over && d.over != told && GetWindow(d.over, GW_OWNER) == file && GetTickCount64() - since < JUST_OPENED && GetWindowTextW(d.over, title, MAX_PATH) && ownFolderName(title)) {
      PostMessageW(d.over, WM_USER + 102 /* TDM_CLICK_BUTTON */, IDCANCEL, 0);
      told = d.over;
      say(L"Havi Hub: a mod's \"save as\" goes on without looking at %ls.", title);
    }
    Sleep(file ? 50 : g_dialogs ? 25 : 100);
  }
  CoUninitialize();
  return 0;
}

// ---------------------------------------------------------------- opening
// Minecraft opens links and folders ("Abrir carpeta de paquetes de recursos",
// a link in the chat, a screenshot) with "rundll32 url.dll,FileProtocolHandler
// <uri>"; started inside the sandbox, it can't reach the browser or the file
// explorer. Each program the game starts is announced to this program (the
// job's messages): one of those is ended at once and what it asked for is
// opened from here, only if it is a web page (http, https), a folder the
// game may use, or a picture or text file in its game folder. Nothing else
// is opened, so a mod can't use it to run a program outside the sandbox.
static const wchar_t *g_instDir, *g_mcDir;

// Where an open file or folder really is, past junctions, links and short
// (8.3) names, as C:\\… ('' if it isn't on a drive of this computer)
static BOOL handlePath(HANDLE h, wchar_t *out, size_t cap) {
  wchar_t buf[MAX_PATH * 4 + 8];
  DWORD n = GetFinalPathNameByHandleW(h, buf, MAX_PATH * 4 + 8, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  if (!n || n >= MAX_PATH * 4 + 8) return FALSE;
  const wchar_t *p = buf;
  if (!wcsncmp(p, L"\\\\?\\", 4)) p += 4;
  if (!(iswalpha(p[0]) && p[1] == L':' && p[2] == L'\\')) return FALSE;  // \\?\\UNC\\…: a network share
  if (wcslen(p) >= cap) return FALSE;
  wcscpy(out, p);
  return TRUE;
}

static BOOL realPath(const wchar_t *p, wchar_t *out, size_t cap) {
  HANDLE h = CreateFileW(p, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
  if (h == INVALID_HANDLE_VALUE) return FALSE;
  BOOL ok = handlePath(h, out, cap);
  CloseHandle(h);
  return ok;
}

// full: a real path (handlePath). The folder is compared by where it
// really is too (a games folder that is a junction to another disk…).
static BOOL insideDir(const wchar_t *full, const wchar_t *dir) {
  if (!dir || !*dir) return FALSE;
  wchar_t d[MAX_PATH * 4];
  if (!realPath(dir, d, MAX_PATH * 4) && !GetFullPathNameW(dir, MAX_PATH * 4, d, NULL)) return FALSE;
  size_t n = wcslen(d);
  while (n && (d[n - 1] == L'\\' || d[n - 1] == L'/')) d[--n] = 0;
  return !_wcsnicmp(full, d, n) && (full[n] == 0 || full[n] == L'\\');
}

static BOOL mayOpenFolder(const wchar_t *full) {
  if (insideDir(full, g_mcDir) || insideDir(full, g_instDir)) return TRUE;
  for (int i = 0; i < g_grantCount; i++)
    if (insideDir(full, g_grants[i].path)) return TRUE;
  return FALSE;
}

static BOOL safeFileType(const wchar_t *full) {
  const wchar_t *dot = wcsrchr(full, L'.');
  const wchar_t *slash = wcsrchr(full, L'\\');
  if (!dot || (slash && dot < slash)) return FALSE;
  const wchar_t *ok[] = {L".png", L".jpg", L".jpeg", L".gif", L".txt", L".log"};
  for (int i = 0; i < 6; i++)
    if (!_wcsicmp(dot, ok[i])) return TRUE;
  return FALSE;
}

static int hexv(wchar_t c) {
  if (c >= L'0' && c <= L'9') return c - L'0';
  if (c >= L'a' && c <= L'f') return c - L'a' + 10;
  if (c >= L'A' && c <= L'F') return c - L'A' + 10;
  return -1;
}

// a file: URI or a path, as a full Windows path ('' if it isn't one)
static BOOL uriToPath(const wchar_t *uri, wchar_t *out, size_t cap) {
  const wchar_t *p = uri;
  if (startsWithI(p, L"file:")) {
    p += 5;
    if (p[0] == L'/' && p[1] == L'/') {
      p += 2;
      if (*p != L'/') return FALSE;  // file://server/…: not a folder on this computer
    }
    while (*p == L'/') p++;
  }
  // percent-decoding, as UTF-8
  char bytes[MAX_PATH * 6];
  size_t n = 0;
  for (; *p && n + 4 < sizeof(bytes); p++) {
    if (*p == L'%' && hexv(p[1]) >= 0 && hexv(p[2]) >= 0) {
      bytes[n++] = (char)(hexv(p[1]) * 16 + hexv(p[2]));
      p += 2;
    } else {
      // (an emoji is two units, and one character only with both)
      int units = (p[0] >= 0xD800 && p[0] <= 0xDBFF && p[1] >= 0xDC00 && p[1] <= 0xDFFF) ? 2 : 1;
      n += WideCharToMultiByte(CP_UTF8, 0, p, units, bytes + n, (int)(sizeof(bytes) - n - 1), NULL, NULL);
      p += units - 1;
    }
  }
  bytes[n] = 0;
  wchar_t path[MAX_PATH * 4];
  if (!MultiByteToWideChar(CP_UTF8, 0, bytes, -1, path, MAX_PATH * 4)) return FALSE;
  for (wchar_t *c = path; *c; c++) {
    if (*c == L'/') *c = L'\\';
    if (*c < 32 || *c == L'"' || *c == L'*' || *c == L'?' || *c == L'<' || *c == L'>' || *c == L'|') return FALSE;
  }
  if (!(iswalpha(path[0]) && path[1] == L':' && path[2] == L'\\')) return FALSE;
  // no ':' after the drive: a file's hidden streams (x.txt:y)
  if (wcschr(path + 2, L':')) return FALSE;
  return GetFullPathNameW(path, (DWORD)cap, out, NULL) > 0;
}

// Opening a file: a copy of it, read from the very file that was checked,
// in a folder of the person's own the game can't reach (it can't change it
// or swap it afterwards). A picture must really be one (its first bytes).
static BOOL viewCopy(HANDLE src, const wchar_t *name, BOOL picture, wchar_t *out, size_t cap) {
  LARGE_INTEGER size;
  if (!GetFileSizeEx(src, &size) || size.QuadPart > 256LL * 1024 * 1024) return FALSE;
  BYTE head[8] = {0};
  DWORD got = 0;
  if (!ReadFile(src, head, 8, &got, NULL)) return FALSE;
  if (picture) {
    static const BYTE png[8] = {0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a};
    BOOL ok = (got >= 8 && !memcmp(head, png, 8)) || (got >= 3 && head[0] == 0xff && head[1] == 0xd8 && head[2] == 0xff) || (got >= 4 && !memcmp(head, "GIF8", 4));
    if (!ok) return FALSE;
  }
  wchar_t tmp[MAX_PATH], dir[MAX_PATH * 2];
  if (!GetTempPathW(MAX_PATH, tmp)) return FALSE;
  _snwprintf(dir, MAX_PATH * 2 - 1, L"%lsHaviHub-view-%lu-%llu", tmp, GetCurrentProcessId(), (unsigned long long)GetTickCount64());
  dir[MAX_PATH * 2 - 1] = 0;
  if (!CreateDirectoryW(dir, NULL)) return FALSE;
  if ((size_t)_snwprintf(out, cap - 1, L"%ls\\%ls", dir, name) >= cap - 1) return FALSE;
  out[cap - 1] = 0;
  HANDLE dst = CreateFileW(out, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
  if (dst == INVALID_HANDLE_VALUE) return FALSE;
  BOOL ok = TRUE;
  DWORD put;
  if (got && (!WriteFile(dst, head, got, &put, NULL) || put != got)) ok = FALSE;
  static BYTE buf[65536];
  while (ok) {
    if (!ReadFile(src, buf, sizeof(buf), &got, NULL)) ok = FALSE;
    else if (!got) break;
    else if (!WriteFile(dst, buf, got, &put, NULL) || put != got) ok = FALSE;
  }
  CloseHandle(dst);
  if (!ok) DeleteFileW(out);
  return ok;
}

// copies opened for an earlier game, after half a day
static void sweepViews(void) {
  wchar_t tmp[MAX_PATH], pat[MAX_PATH * 2];
  if (!GetTempPathW(MAX_PATH, tmp)) return;
  _snwprintf(pat, MAX_PATH * 2 - 1, L"%lsHaviHub-view-*", tmp);
  pat[MAX_PATH * 2 - 1] = 0;
  WIN32_FIND_DATAW fd;
  HANDLE f = FindFirstFileW(pat, &fd);
  if (f == INVALID_HANDLE_VALUE) return;
  FILETIME now;
  GetSystemTimeAsFileTime(&now);
  ULONGLONG t = ((ULONGLONG)now.dwHighDateTime << 32) | now.dwLowDateTime;
  do {
    ULONGLONG w = ((ULONGLONG)fd.ftLastWriteTime.dwHighDateTime << 32) | fd.ftLastWriteTime.dwLowDateTime;
    if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) || t - w < 12ULL * 3600 * 10000000) continue;
    wchar_t dir[MAX_PATH * 2], inner[MAX_PATH * 2];
    _snwprintf(dir, MAX_PATH * 2 - 1, L"%ls%ls", tmp, fd.cFileName);
    dir[MAX_PATH * 2 - 1] = 0;
    _snwprintf(inner, MAX_PATH * 2 - 1, L"%ls\\*", dir);
    inner[MAX_PATH * 2 - 1] = 0;
    WIN32_FIND_DATAW in;
    HANDLE g = FindFirstFileW(inner, &in);
    if (g != INVALID_HANDLE_VALUE) {
      do {
        if (in.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        wchar_t file[MAX_PATH * 3];
        _snwprintf(file, MAX_PATH * 3 - 1, L"%ls\\%ls", dir, in.cFileName);
        file[MAX_PATH * 3 - 1] = 0;
        DeleteFileW(file);
      } while (FindNextFileW(g, &in));
      FindClose(g);
    }
    RemoveDirectoryW(dir);
  } while (FindNextFileW(f, &fd));
  FindClose(f);
}

// ---------------------------------------------------------------- in front
// What is opened for the game must be seen: Windows lets a program put a
// window in front only if it is the one in use, and this one never is, so the
// folder opened behind the game. The last program that had some input may too:
// an empty mouse event (it doesn't move, it presses nothing) makes this one be
// it, and it passes the permission on to whatever opens. That lasts until the
// person moves the mouse, so it is done again for a few seconds, until
// something else is in front; and a window that is there and stays behind (a
// folder that was already open, a browser's) is brought by hand.
// Only from the game's window, or right after the person said yes to it in Havi
// Hub: never over another program they went to.
#define FRONT_MS 4000
#define FRONT_WINDOWS 512
typedef struct {
  HWND from;                    // what was in front
  HWND had[FRONT_WINDOWS];      // the windows there were
  int hadCount;
  wchar_t folder[MAX_PATH];     // a folder's name; "" for anything else
  wchar_t browser[MAX_PATH * 2];  // who opens a web page; "" for anything else
  ULONGLONG since;
  HWND found;
} Front;

static BOOL imageOf(DWORD pid, wchar_t *out, DWORD cap) {
  HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!h) return FALSE;
  BOOL ok = QueryFullProcessImageNameW(h, 0, out, &cap);
  CloseHandle(h);
  return ok;
}

// a window a person can go to: on the screen or minimized, not a tool's
static BOOL isWindowToSee(HWND h) {
  RECT r;
  if (!IsWindowVisible(h) || GetWindow(h, GW_OWNER) || (GetWindowLongW(h, GWL_EXSTYLE) & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) || !GetWindowTextLengthW(h)) return FALSE;
  return IsIconic(h) || (GetWindowRect(h, &r) && r.right > r.left && r.bottom > r.top);
}

static BOOL CALLBACK noteWindow(HWND h, LPARAM lp) {
  Front *f = (Front *)lp;
  if (f->hadCount < FRONT_WINDOWS && isWindowToSee(h)) f->had[f->hadCount++] = h;
  return TRUE;
}

// Whether a window's title says it shows that folder: its name, or its path,
// alone or before " - Explorer" (and " and 2 more tabs")
static BOOL titleIsFolder(const wchar_t *title, const wchar_t *folder) {
  size_t n = wcslen(folder), t = wcslen(title);
  if (!n || t < n) return FALSE;
  for (const wchar_t *p = title; (p = wcschr(p, folder[0])) != NULL; p++) {
    if (_wcsnicmp(p, folder, n)) continue;
    if ((p == title || p[-1] == L'\\') && (!p[n] || p[n] == L' ')) return TRUE;
  }
  return FALSE;
}

// (from the one in front to the one at the back: the first that will do)
static BOOL CALLBACK findOpened(HWND h, LPARAM lp) {
  Front *f = (Front *)lp;
  DWORD pid = 0;
  GetWindowThreadProcessId(h, &pid);
  if (h == f->from || pid == g_gamePid || pid == GetCurrentProcessId() || !isWindowToSee(h)) return TRUE;
  BOOL isNew = TRUE;
  for (int i = 0; i < f->hadCount && isNew; i++) isNew = f->had[i] != h;
  wchar_t text[MAX_PATH * 2] = L"";
  BOOL ok;
  if (f->folder[0]) {
    GetClassNameW(h, text, MAX_PATH);
    ok = !wcscmp(text, L"CabinetWClass");
    GetWindowTextW(h, text, MAX_PATH * 2);
    ok = ok && (isNew || titleIsFolder(text, f->folder));
  } else if (f->browser[0]) {
    ok = imageOf(pid, text, MAX_PATH * 2) && !_wcsicmp(text, f->browser);
  } else ok = isNew;
  if (!ok) return TRUE;
  f->found = h;
  return FALSE;
}

static void takeTheRight(void) {
  INPUT in;
  ZeroMemory(&in, sizeof(in));
  in.type = INPUT_MOUSE;
  SendInput(1, &in, sizeof(in));
  AllowSetForegroundWindow(ASFW_ANY);
}

static void bringUp(HWND h) {
  if (IsIconic(h)) ShowWindowAsync(h, SW_RESTORE);
  takeTheRight();
  SetForegroundWindow(h);
  if (GetForegroundWindow() == h) return;
  // over the others at least, and not kept there
  SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
  SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
}

static DWORD WINAPI bringInFront(LPVOID arg) {
  Front *f = (Front *)arg;
  // (what opens brings itself, most times; a browser's window is there from
  // the start and may be another one: it is given longer)
  DWORD patience = f->browser[0] ? 1200 : 250;
  for (;;) {
    HWND now = GetForegroundWindow();
    ULONGLONG gone = GetTickCount64() - f->since;
    // (nothing in front for an instant: one goes and the other comes)
    if ((now && now != f->from) || gone > FRONT_MS || g_gameDone) break;
    takeTheRight();
    if (gone > patience) {
      f->found = NULL;
      EnumWindows(findOpened, (LPARAM)f);
      if (f->found) bringUp(f->found);
    }
    Sleep(60);
  }
  free(f);
  return 0;
}

// Opens it and leaves it in front. folder: its whole path, when it is one.
// asked: the person has just said yes to it (in Havi Hub, then in front)
static void openInFront(const wchar_t *verb, const wchar_t *what, const wchar_t *folder, BOOL asked) {
  HWND from = GetForegroundWindow();
  DWORD pid = 0;
  if (from) GetWindowThreadProcessId(from, &pid);
  Front *f = asked || (pid && pid == g_gamePid) ? (Front *)calloc(1, sizeof(Front)) : NULL;
  if (f) {
    f->from = from;
    if (folder) {
      const wchar_t *leaf = wcsrchr(folder, L'\\');
      _snwprintf(f->folder, MAX_PATH - 1, L"%ls", leaf && leaf[1] ? leaf + 1 : folder);
    } else if (startsWithI(what, L"http")) {
      DWORD n = MAX_PATH * 2;
      if (AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_EXECUTABLE, L"https", L"open", f->browser, &n) != S_OK) f->browser[0] = 0;
    }
    EnumWindows(noteWindow, (LPARAM)f);
    takeTheRight();
  }
  ShellExecuteW(NULL, verb, what, NULL, NULL, SW_SHOWNORMAL);
  if (!f) return;
  f->since = GetTickCount64();
  HANDLE t = CreateThread(NULL, 0, bringInFront, f, 0, NULL);
  if (t) CloseHandle(t);
  else free(f);
}

// ---------------------------------------------------------------- "save as", from outside
// The dialog a mod opens to save or open a file is Windows' own, but drawn by
// the game, inside the sandbox: it has none of the person's folders (Desktop,
// Downloads, what they pinned). So this program shows that dialog itself, with
// everything in it, and answers the game's (hidden meanwhile) with a name the
// game may use. The game never learns what else is there:
//  - to save, a name in the profile's "exports" folder. Where the person said is
//    noted (saves\<id>.txt: the profile, that name, the place and the mod's own name), and Havi Hub
//    takes the finished file there (src/main/app/exports.js);
//  - to open, a copy of the file they chose, in a folder that this game may read
//    and not write (or the file itself, if it is one of the profile's).
// Only kinds of files that no program runs, and never what is Havi Hub's or the
// launcher's (the accounts). When something isn't as expected, the game's own
// dialog is shown, as before.
#define DEFINE_HH_GUID(n, a, b, c, d0, d1, d2, d3, d4, d5, d6, d7) static const GUID n = {a, b, c, {d0, d1, d2, d3, d4, d5, d6, d7}}
DEFINE_HH_GUID(HH_CLSID_SaveDialog, 0xC0B4E2F3, 0xBA21, 0x4773, 0x8D, 0xBA, 0x33, 0x5E, 0xC9, 0x46, 0xEB, 0x8B);
DEFINE_HH_GUID(HH_CLSID_OpenDialog, 0xDC1C5A9C, 0xE88A, 0x4DDE, 0xA5, 0xA1, 0x60, 0xF8, 0x2A, 0x20, 0xAE, 0xF7);
DEFINE_HH_GUID(HH_IID_FileDialog, 0x42F85136, 0xDB7E, 0x439C, 0x85, 0xF1, 0xE4, 0x07, 0x5D, 0x13, 0x5F, 0xC8);
DEFINE_HH_GUID(HH_IID_OleWindow, 0x00000114, 0x0000, 0x0000, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46);
DEFINE_HH_GUID(HH_IID_ShellItem, 0x43826D1E, 0xE718, 0x42EE, 0xBC, 0x55, 0xA1, 0xE2, 0x61, 0xC3, 0x7B, 0xFE);
// (ours, for Windows to remember the last folder of each)
DEFINE_HH_GUID(HH_SAVES_IN, 0x6d1c1b7e, 0x3a52, 0x4d0e, 0x9b, 0x1f, 0x48, 0x41, 0x56, 0x49, 0x48, 0x01);
DEFINE_HH_GUID(HH_OPENS_IN, 0x6d1c1b7e, 0x3a52, 0x4d0e, 0x9b, 0x1f, 0x48, 0x41, 0x56, 0x49, 0x48, 0x02);

// (src/shared/exportkinds.js)
static const wchar_t *SAFE_KINDS[] = {L"mp4", L"mkv", L"webm", L"mov", L"avi", L"gif", L"png", L"apng", L"webp", L"jpg", L"jpeg", L"exr", L"ogg", L"opus", L"mp3", L"wav", L"flac", L"aac", L"schem", L"schematic", L"litematic", L"bp", L"nbt", L"obj", L"mtl", L"stl", L"glb", L"gltf", L"csv", L"txt", L"json", L"mcpr", L"zip"};
#define KIND_COUNT (int)(sizeof(SAFE_KINDS) / sizeof(SAFE_KINDS[0]))
#define KIND_VIDEO 5     // the first are videos,
#define KIND_PICTURE 12  // then pictures,
#define KIND_SOUND 18    // sounds, and the rest

static const wchar_t *g_instId;
static wchar_t g_savesDir[MAX_PATH * 4], g_givenDir[MAX_PATH * 4], g_ownDir[MAX_PATH * 4], g_dataDir[MAX_PATH * 4];

// which kind a name is, by its ending; -1: none of them; -2: it has no ending
static int kindOf(const wchar_t *name) {
  const wchar_t *slash = wcsrchr(name, L'\\');
  const wchar_t *dot = wcsrchr(slash ? slash : name, L'.');
  if (!dot || !dot[1]) return -2;
  for (int i = 0; i < KIND_COUNT; i++)
    if (!_wcsicmp(dot + 1, SAFE_KINDS[i])) return i;
  return -1;
}

typedef struct {
  HWND theirs, box, owner;  // the game's dialog, where its name is written, its window
  BOOL save;
  wchar_t name[MAX_PATH];
  int kind;
  IFileDialog *d;
  HWND ours;
  ULONGLONG since;
} Ask;
static Ask g_ask;

// The box with the name: 1001 in a "save as", 1148 in an "open" (1152, a
// folder, is left to the game's own dialog)
static BOOL CALLBACK findBox(HWND h, LPARAM lp) {
  Ask *a = (Ask *)lp;
  int id = GetDlgCtrlID(h);
  wchar_t cls[8] = L"";
  if ((id != 1001 && id != 1148) || !GetClassNameW(h, cls, 8) || wcscmp(cls, L"Edit")) return TRUE;
  a->box = h;
  a->save = id == 1001;
  return FALSE;
}

// The kind the dialog is for, by its list of types ("MP4 (*.mp4)", or only "MP4
// video"): a name comes without its ending for whoever has Explorer hide them,
// as Windows does unless told otherwise
static BOOL CALLBACK findKind(HWND h, LPARAM lp) {
  Ask *a = (Ask *)lp;
  wchar_t text[MAX_PATH] = L"";
  DWORD_PTR n = 0;
  GetClassNameW(h, text, MAX_PATH);
  if (wcscmp(text, L"ComboBox") || !SendMessageTimeoutW(h, WM_GETTEXT, MAX_PATH - 1, (LPARAM)text, SMTO_ABORTIFHUNG, 1000, &n)) return TRUE;
  text[MAX_PATH - 1] = 0;
  const wchar_t *p = wcsstr(text, L"*.");
  for (p = p ? p + 2 : text; *p;) {
    size_t len = 0;
    while (iswalnum(p[len])) len++;
    wchar_t name[MAX_PATH + 2] = L"x.";
    wcsncat(name, p, len);
    int k = len ? kindOf(name) : -1;
    if (k >= 0) {
      a->kind = k;
      return FALSE;
    }
    p += len ? len : 1;
  }
  return TRUE;
}

// The name written in the game's dialog as if it were typed: one that is only
// put there is not taken for a change (it would use the one it had)
static BOOL writeName(const wchar_t *name) {
  HWND box = g_ask.box;
  wchar_t now[MAX_PATH * 4 + 64] = L"";
  DWORD_PTR r = 0;
  for (int way = 0; way < 2; way++) {
    if (way == 0) {
      SendMessageTimeoutW(box, EM_SETSEL, 0, -1, SMTO_ABORTIFHUNG, 3000, &r);
      SendMessageTimeoutW(box, EM_REPLACESEL, TRUE, (LPARAM)name, SMTO_ABORTIFHUNG, 3000, &r);
    } else SendMessageTimeoutW(box, WM_SETTEXT, 0, (LPARAM)name, SMTO_ABORTIFHUNG, 3000, &r);
    SendMessageTimeoutW(box, EM_SETMODIFY, TRUE, 0, SMTO_ABORTIFHUNG, 3000, &r);
    HWND up = GetParent(box);
    if (up) {
      SendMessageTimeoutW(up, WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(box), EN_UPDATE), (LPARAM)box, SMTO_ABORTIFHUNG, 3000, &r);
      SendMessageTimeoutW(up, WM_COMMAND, MAKEWPARAM(GetDlgCtrlID(box), EN_CHANGE), (LPARAM)box, SMTO_ABORTIFHUNG, 3000, &r);
    }
    if (!SendMessageTimeoutW(box, WM_GETTEXT, MAX_PATH * 4 + 63, (LPARAM)now, SMTO_ABORTIFHUNG, 3000, &r)) return FALSE;
    if (!wcscmp(now, name)) return TRUE;
  }
  return FALSE;
}

static BOOL inFolder(const wchar_t *p, const wchar_t *dir) {
  return dir[0] && insideDir(p, dir);
}

static void showTheirs(void) {
  unveil();
  if (!IsWindow(g_ask.theirs)) return;
  ShowWindowAsync(g_ask.theirs, SW_SHOW);
  bringUp(g_ask.theirs);
}

// ours in front of the game, and gone if the game's goes (or the game itself)
static VOID CALLBACK tendOurs(HWND w, UINT m, UINT_PTR id, DWORD t) {
  (void)w, (void)m, (void)id, (void)t;
  Ask *a = &g_ask;
  if (!a->d) return;
  if (!IsWindow(a->theirs) || g_gameDone) {
    a->d->lpVtbl->Close(a->d, HRESULT_FROM_WIN32(ERROR_CANCELLED));
    return;
  }
  // (one hidden while it was still opening shows itself again when it ends)
  if (IsWindowVisible(a->theirs)) ShowWindowAsync(a->theirs, SW_HIDE);
  if (!a->ours) {
    IOleWindow *o = NULL;
    if (SUCCEEDED(a->d->lpVtbl->QueryInterface(a->d, &HH_IID_OleWindow, (void **)&o)) && o) {
      if (FAILED(o->lpVtbl->GetWindow(o, &a->ours))) a->ours = NULL;
      o->lpVtbl->Release(o);
    }
  }
  // (only over the game: someone who went to another window is left alone)
  HWND now = GetForegroundWindow();
  DWORD pid = 0;
  if (now) GetWindowThreadProcessId(now, &pid);
  if (a->ours && IsWindowVisible(a->ours) && now != a->ours && (!now || pid == g_gamePid) && GetTickCount64() - a->since < FRONT_MS) bringUp(a->ours);
}

static void beginsIn(IFileDialog *d, const wchar_t *dir, BOOL always) {
  IShellItem *i = NULL;
  if (SUCCEEDED(SHCreateItemFromParsingName(dir, NULL, &HH_IID_ShellItem, (void **)&i)) && i) {
    if (always) d->lpVtbl->SetFolder(d, i);
    else d->lpVtbl->SetDefaultFolder(d, i);
    i->lpVtbl->Release(i);
  }
}

// Windows' own dialog → what the person chose, or FALSE. *failed: it could not
// be shown
static BOOL chosenPath(Ask *a, wchar_t *out, size_t cap, BOOL *failed) {
  IFileDialog *d = NULL;
  *failed = TRUE;
  if (FAILED(CoCreateInstance(a->save ? &HH_CLSID_SaveDialog : &HH_CLSID_OpenDialog, NULL, CLSCTX_INPROC_SERVER, &HH_IID_FileDialog, (void **)&d)) || !d) return FALSE;
  FILEOPENDIALOGOPTIONS o = 0;
  d->lpVtbl->GetOptions(d, &o);
  o |= FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR | FOS_DONTADDTORECENT;
  o |= a->save ? FOS_OVERWRITEPROMPT | FOS_NOREADONLYRETURN : FOS_FILEMUSTEXIST;
  d->lpVtbl->SetOptions(d, o);
  d->lpVtbl->SetClientGuid(d, a->save ? &HH_SAVES_IN : &HH_OPENS_IN);
  wchar_t spec[KIND_COUNT * 14] = L"";
  COMDLG_FILTERSPEC f = {L"", spec};
  if (a->save) {
    const KNOWNFOLDERID *place = a->kind < 0 ? &HH_DOWNLOADS : a->kind < KIND_VIDEO ? &HH_VIDEOS : a->kind < KIND_PICTURE ? &HH_PICTURES : a->kind < KIND_SOUND ? &HH_MUSIC : &HH_DOWNLOADS;
    PWSTR p = NULL;
    if (SUCCEEDED(SHGetKnownFolderPath(place, 0, NULL, &p)) && p) beginsIn(d, p, FALSE);
    if (p) CoTaskMemFree(p);
    if (a->kind >= 0) {
      _snwprintf(spec, KIND_COUNT * 14 - 1, L"*.%ls", SAFE_KINDS[a->kind]);
      f.pszName = spec;
      d->lpVtbl->SetFileTypes(d, 1, &f);
      d->lpVtbl->SetDefaultExtension(d, SAFE_KINDS[a->kind]);
    }
    d->lpVtbl->SetFileName(d, a->name);
  } else {
    for (int i = 0; i < KIND_COUNT; i++) {
      wcscat(spec, i ? L";*." : L"*.");
      wcscat(spec, SAFE_KINDS[i]);
    }
    f.pszName = L"Minecraft";
    d->lpVtbl->SetFileTypes(d, 1, &f);
    beginsIn(d, g_mcDir, FALSE);
  }
  a->ours = NULL;
  a->since = GetTickCount64();
  a->d = d;
  UINT_PTR timer = SetTimer(NULL, 0, 80, tendOurs);
  HRESULT hr = d->lpVtbl->Show(d, NULL);
  if (timer) KillTimer(NULL, timer);
  a->d = NULL;
  BOOL ok = FALSE;
  *failed = FAILED(hr) && hr != HRESULT_FROM_WIN32(ERROR_CANCELLED);
  if (SUCCEEDED(hr)) {
    IShellItem *i = NULL;
    PWSTR p = NULL;
    if (SUCCEEDED(d->lpVtbl->GetResult(d, &i)) && i && SUCCEEDED(i->lpVtbl->GetDisplayName(i, SIGDN_FILESYSPATH, &p)) && p && wcslen(p) < cap) {
      wcscpy(out, p);
      ok = TRUE;
    }
    if (p) CoTaskMemFree(p);
    if (i) i->lpVtbl->Release(i);
  }
  d->lpVtbl->Release(d);
  return ok;
}

static BOOL newId(wchar_t *out) {
  GUID g;
  if (FAILED(CoCreateGuid(&g))) return FALSE;
  _snwprintf(out, 17, L"%08lx%04x%04x", g.Data1, g.Data2, g.Data3);
  out[16] = 0;
  return TRUE;
}

static BOOL isThere(const wchar_t *p) { return GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES; }

// The name for the game (in "exports", one that isn't taken) of what is saved
// in `to`, noted for Havi Hub
static BOOL noteSave(wchar_t *to, size_t cap, int kind, wchar_t *forGame, size_t gameCap, wchar_t *note) {
  // (what the game writes is of the kind it said)
  if (kind >= 0 && kindOf(to) != kind) {
    size_t n = wcslen(to);
    wchar_t was[MAX_PATH * 4];
    _snwprintf(was, MAX_PATH * 4 - 1, L"%ls", to);
    was[MAX_PATH * 4 - 1] = 0;
    if (n + 24 >= cap) return FALSE;
    // (they weren't asked about one with that ending: never over it)
    for (int i = 1; i < 1000; i++) {
      if (i == 1) _snwprintf(to, cap - 1, L"%ls.%ls", was, SAFE_KINDS[kind]);
      else _snwprintf(to, cap - 1, L"%ls (%d).%ls", was, i, SAFE_KINDS[kind]);
      to[cap - 1] = 0;
      if (!isThere(to)) break;
    }
  }
  const wchar_t *leaf = wcsrchr(to, L'\\');
  if (!leaf || !leaf[1]) return FALSE;
  leaf++;
  const wchar_t *dot = wcsrchr(leaf, L'.');
  int base = (int)(dot ? (size_t)(dot - leaf) : wcslen(leaf));
  // (a name without its ending, for a dialog that doesn't say its kind either:
  // the mod saves with the name it had thought of, which has it, and Havi Hub
  // finds it by that one)
  if (kind < 0) forGame[0] = 0;
  wchar_t dir[MAX_PATH * 4];
  _snwprintf(dir, MAX_PATH * 4 - 1, L"%ls\\exports", g_mcDir);
  dir[MAX_PATH * 4 - 1] = 0;
  for (wchar_t *c = dir; *c; c++)
    if (*c == L'/') *c = L'\\';
  if (kind >= 0) CreateDirectoryW(dir, NULL);
  for (int i = 1; kind >= 0; i++) {
    if (i == 1) _snwprintf(forGame, gameCap - 1, L"%ls\\%ls", dir, leaf);
    else _snwprintf(forGame, gameCap - 1, L"%ls\\%.*ls (%d)%ls", dir, base, leaf, i, dot ? dot : L"");
    forGame[gameCap - 1] = 0;
    if (!isThere(forGame)) break;
    if (i == 1000) return FALSE;
  }
  wchar_t id[17], tmp[MAX_PATH * 4 + 32];
  if (!newId(id)) return FALSE;
  CreateDirectoryW(g_savesDir, NULL);
  _snwprintf(note, MAX_PATH * 4 + 31, L"%ls\\%ls.txt", g_savesDir, id);
  _snwprintf(tmp, MAX_PATH * 4 + 31, L"%ls\\%ls.tmp", g_savesDir, id);
  note[MAX_PATH * 4 + 31] = tmp[MAX_PATH * 4 + 31] = 0;
  // (and the name the mod had thought of, in case it goes by that one)
  wchar_t *lines[4] = {(wchar_t *)g_instId, forGame[0] ? wcsrchr(forGame, L'\\') + 1 : L"", to, g_ask.name};
  return g_instId && writeLines(tmp, lines, 4) && MoveFileExW(tmp, note, MOVEFILE_REPLACE_EXISTING);
}

// What the game gets of the file the person opened: its own path if it is in
// the profile, or a copy it can only read
static BOOL giveFile(const wchar_t *from, wchar_t *forGame, size_t cap) {
  wchar_t real[MAX_PATH * 4], dir[MAX_PATH * 4], realDir[MAX_PATH * 4], id[17], to[MAX_PATH * 4 + 32];
  // opened once, with nobody else writing in it nor moving it: what is checked
  // is what is copied (in a folder the game may write to, it could change it)
  HANDLE src = CreateFileW(from, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
  if (src == INVALID_HANDLE_VALUE) src = CreateFileW(from, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
  if (src == INVALID_HANDLE_VALUE) return FALSE;
  BOOL ok = FALSE;
  if (GetFileType(src) != FILE_TYPE_DISK) goto end;
  if (!handlePath(src, real, MAX_PATH * 4)) {
    // (a folder of another computer: its path as it is)
    if (from[0] != L'\\' || from[1] != L'\\') goto end;
    _snwprintf(real, MAX_PATH * 4 - 1, L"%ls", from);
    real[MAX_PATH * 4 - 1] = 0;
  } else {
    if (insideDir(real, g_mcDir)) {
      _snwprintf(forGame, cap - 1, L"%ls", from);
      forGame[cap - 1] = 0;
      ok = TRUE;
      goto end;
    }
    // (a link in the profile that leads out of it: the person saw the link's
    // name, and the game may have made it)
    _snwprintf(dir, MAX_PATH * 4 - 1, L"%ls", from);
    dir[MAX_PATH * 4 - 1] = 0;
    wchar_t *slash = wcsrchr(dir, L'\\');
    if (!slash) goto end;
    slash[slash == dir + 2 ? 1 : 0] = 0;  // ("C:\" keeps its bar)
    if (insideDir(from, g_mcDir) || !realPath(dir, realDir, MAX_PATH * 4) || insideDir(realDir, g_mcDir)) goto end;
    if (inFolder(real, g_ownDir) || inFolder(real, g_dataDir)) goto end;
  }
  if (kindOf(real) < 0 || !g_givenDir[0] || !newId(id)) goto end;
  _snwprintf(to, MAX_PATH * 4 + 31, L"%ls\\%ls", g_givenDir, id);
  to[MAX_PATH * 4 + 31] = 0;
  if (!CreateDirectoryW(to, NULL)) goto end;
  _snwprintf(forGame, cap - 1, L"%ls\\%ls", to, wcsrchr(real, L'\\') + 1);
  forGame[cap - 1] = 0;
  HANDLE dst = CreateFileW(forGame, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
  if (dst == INVALID_HANDLE_VALUE) goto end;
  static char buf[1 << 20];
  DWORD got = 0, put = 0;
  ok = TRUE;
  while (ok && (ok = ReadFile(src, buf, sizeof(buf), &got, NULL)) && got) ok = WriteFile(dst, buf, got, &put, NULL) && put == got && !g_gameDone;
  CloseHandle(dst);
  if (!ok) DeleteFileW(forGame);
end:
  CloseHandle(src);
  return ok;
}

static BOOL closed(int ms) {
  for (int t = 0; t < ms; t += 50) {
    if (!IsWindow(g_ask.theirs)) return TRUE;
    Sleep(50);
  }
  return !IsWindow(g_ask.theirs);
}

static DWORD WINAPI askWhere(LPVOID unused) {
  (void)unused;
  Ask *a = &g_ask;
  // (sharp on every screen, as the programs of today)
  HMODULE u = GetModuleHandleW(L"user32.dll");
  SetThreadDpiFn setDpi = u ? (SetThreadDpiFn)(void *)GetProcAddress(u, "SetThreadDpiAwarenessContext") : NULL;
  if (setDpi) setDpi((void *)(INT_PTR)-4);
  CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  static wchar_t to[MAX_PATH * 4], forGame[MAX_PATH * 4 + 64], note[MAX_PATH * 4 + 32];
  BOOL failed = FALSE, done = FALSE;
  note[0] = 0;
  takeTheRight();
  BOOL chose = chosenPath(a, to, MAX_PATH * 4, &failed);
  if (IsWindow(a->theirs) && !failed) {
    if (chose) chose = a->save ? noteSave(to, MAX_PATH * 4, a->kind, forGame, MAX_PATH * 4 + 64, note) : giveFile(to, forGame, MAX_PATH * 4 + 64);
    AllowSetForegroundWindow(g_gamePid);
    if (chose) {
      chose = !forGame[0] || writeName(forGame);
      if (chose) PostMessageW(a->theirs, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED), (LPARAM)GetDlgItem(a->theirs, IDOK));
      done = chose && closed(3000);
    } else {
      PostMessageW(a->theirs, WM_COMMAND, MAKEWPARAM(IDCANCEL, BN_CLICKED), (LPARAM)GetDlgItem(a->theirs, IDCANCEL));
      done = closed(3000);
    }
  }
  if (done) {
    say(chose ? (a->save ? L"Havi Hub: a mod saves where the person chose." : L"Havi Hub: a mod got the file the person chose.") : L"Havi Hub: a mod's file dialog was cancelled.");
    if (a->owner && IsWindow(a->owner) && IsWindowVisible(a->owner)) bringUp(a->owner);
  } else {
    if (note[0]) DeleteFileW(note);
    if (IsWindow(a->theirs)) say(L"Havi Hub: a mod's own file dialog is shown.");
    showTheirs();
  }
  g_inPlaceOf = NULL;
  CoUninitialize();
  return 0;
}

// (watchDialogs) → whether this dialog of the game's has been seen to: ours is
// shown in its place, or it is one that is left as it is
static BOOL askOutside(HWND file) {
  Ask *a = &g_ask;
  ZeroMemory(a, sizeof(*a));
  a->theirs = file;
  a->owner = GetWindow(file, GW_OWNER);
  EnumChildWindows(file, findBox, (LPARAM)a);
  if (!a->box || !GetDlgItem(file, IDOK)) return FALSE;
  DWORD_PTR n = 0;
  if (!SendMessageTimeoutW(a->box, WM_GETTEXT, MAX_PATH - 1, (LPARAM)a->name, SMTO_ABORTIFHUNG, 1000, &n)) return FALSE;
  a->name[MAX_PATH - 1] = 0;
  if (a->save) {
    // the name alone, one that a file can have
    wchar_t *leaf = a->name;
    for (wchar_t *c = a->name; *c; c++) {
      if (*c == L'\\' || *c == L'/' || *c == L':') leaf = c + 1;
      else if (*c < 32 || wcschr(L"<>\"|?*", *c)) *c = L'_';
    }
    memmove(a->name, leaf, (wcslen(leaf) + 1) * sizeof(wchar_t));
    if (wcslen(a->name) > 160) return TRUE;
    // (Explorer may hide the endings: then the game's dialog puts its own)
    a->kind = kindOf(a->name);
    if (a->kind == -1) return TRUE;
    if (a->kind == -2) EnumChildWindows(file, findKind, (LPARAM)a);
  }
  g_inPlaceOf = file;
  ShowWindowAsync(file, SW_HIDE);
  HANDLE t = CreateThread(NULL, 0, askWhere, NULL, 0, NULL);
  if (t) CloseHandle(t);
  else {
    showTheirs();
    g_inPlaceOf = NULL;
  }
  return TRUE;
}

// Where the files the person opens are put for this game: read-only, and empty
// at each start
static void emptyGiven(void) {
  wchar_t find[MAX_PATH * 4 + 8];
  _snwprintf(find, MAX_PATH * 4 + 7, L"%ls\\*", g_givenDir);
  find[MAX_PATH * 4 + 7] = 0;
  WIN32_FIND_DATAW fd;
  HANDLE f = FindFirstFileW(find, &fd);
  if (f == INVALID_HANDLE_VALUE) return;
  do {
    if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) || wcslen(fd.cFileName) != 16) continue;
    wchar_t dir[MAX_PATH * 4 + 32], in[MAX_PATH * 5 + 40];
    _snwprintf(dir, MAX_PATH * 4 + 31, L"%ls\\%ls", g_givenDir, fd.cFileName);
    dir[MAX_PATH * 4 + 31] = 0;
    _snwprintf(in, MAX_PATH * 5 + 39, L"%ls\\*", dir);
    in[MAX_PATH * 5 + 39] = 0;
    WIN32_FIND_DATAW fi;
    HANDLE g = FindFirstFileW(in, &fi);
    if (g != INVALID_HANDLE_VALUE) {
      do {
        if (fi.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        _snwprintf(in, MAX_PATH * 5 + 39, L"%ls\\%ls", dir, fi.cFileName);
        in[MAX_PATH * 5 + 39] = 0;
        SetFileAttributesW(in, FILE_ATTRIBUTE_NORMAL);
        DeleteFileW(in);
      } while (FindNextFileW(g, &fi));
      FindClose(g);
    }
    RemoveDirectoryW(dir);
  } while (FindNextFileW(f, &fd));
  FindClose(f);
}

static void readyDialogs(const wchar_t *policy, const wchar_t *name, const wchar_t *instDir, PSID sid, PSID shared) {
  if (!g_dialogs) return;
  besidePolicy(policy, L"saves", g_savesDir, MAX_PATH * 4);
  CreateDirectoryW(g_savesDir, NULL);
  // Havi Hub's folder (the policy is in <it>\sandbox) and the launcher's (the
  // profile is in <it>\instances\<profile>)
  besidePolicy(policy, L"", g_ownDir, MAX_PATH * 4);
  _snwprintf(g_dataDir, MAX_PATH * 4 - 1, L"%ls", instDir);
  g_dataDir[MAX_PATH * 4 - 1] = 0;
  wchar_t *dirs[2] = {g_ownDir, g_dataDir};
  for (int k = 0; k < 2; k++) {
    for (wchar_t *c = dirs[k]; *c; c++)
      if (*c == L'/') *c = L'\\';
    for (int i = 0; i < 2; i++) {
      wchar_t *slash = wcsrchr(dirs[k], L'\\');
      if (slash) *slash = 0;
    }
  }
  besidePolicy(policy, L"given", g_givenDir, MAX_PATH * 4);
  // (the engine writes the policy's path with "/", which Windows opens, but its
  // dialogs take no name that has one)
  for (wchar_t *c = g_givenDir; *c; c++)
    if (*c == L'/') *c = L'\\';
  CreateDirectoryW(g_givenDir, NULL);
  size_t n = wcslen(g_givenDir);
  _snwprintf(g_givenDir + n, MAX_PATH * 4 - n - 1, L"\\%ls", name);
  g_givenDir[MAX_PATH * 4 - 1] = 0;
  CreateDirectoryW(g_givenDir, NULL);
  emptyGiven();
  if (grant(g_givenDir, sid, FALSE)) listParents(g_givenDir, shared);
  else g_givenDir[0] = 0;
}

// A few at once, then one every 3 seconds: a mod can't flood the desktop
// with windows (what is refused doesn't count)
static int g_openTokens = 5;
static ULONGLONG g_openLast;
static BOOL mayOpenNow(void) {
  ULONGLONG now = GetTickCount64();
  if (!g_openLast) g_openLast = now;
  ULONGLONG add = (now - g_openLast) / 3000;
  if (add) {
    g_openTokens += add > 5 ? 5 : (int)add;
    g_openLast += add * 3000;
    if (g_openTokens > 5) {
      g_openTokens = 5;
      g_openLast = now;
    }
  }
  return g_openTokens > 0;
}

// A web page opens in the person's browser, which is out of the sandbox: with
// no network, none; without web pages, only the sites the game itself may
// reach (Mojang's, Microsoft's and those the person allowed for this profile).
// Any other is asked through Havi Hub, as the game's own connections are
// (src/main/app/firewall.js). The same as on Linux (src/main/sandbox.js openSh).
static wchar_t g_netDir[MAX_PATH * 4];  // the policy's folder: net

// the site and the port of an address: a plain name with a dot, or nothing
static BOOL siteOf(const wchar_t *url, char *host, size_t cap, int *port) {
  *port = startsWithI(url, L"http://") ? 80 : 443;
  const wchar_t *p = wcsstr(url, L"://");
  if (!p) return FALSE;
  p += 3;
  size_t n = wcscspn(p, L"/?#\\");
  const wchar_t *colon = wmemchr(p, L':', n);
  if (colon) {
    if (n - (size_t)(colon - p) == 3 && !wcsncmp(colon, L":80", 3)) *port = 80;
    else if (n - (size_t)(colon - p) == 4 && !wcsncmp(colon, L":443", 4)) *port = 443;
    else return FALSE;
    n = (size_t)(colon - p);
  }
  if (n && p[n - 1] == L'.') n--;
  if (!n || n >= cap) return FALSE;
  BOOL dot = FALSE;
  for (size_t i = 0; i < n; i++) {
    wchar_t c = p[i];
    if (c >= L'A' && c <= L'Z') c += 32;
    if (c == L'.') {
      if (!i || p[i - 1] == L'.') return FALSE;
      dot = TRUE;
    } else if (!((c >= L'a' && c <= L'z') || (c >= L'0' && c <= L'9') || c == L'-')) return FALSE;
    host[i] = (char)c;
  }
  host[n] = 0;
  return dot;
}

static BOOL siteKnown(const char *host) {
  wchar_t h[256];
  if (!MultiByteToWideChar(CP_UTF8, 0, host, -1, h, 256)) return FALSE;
  size_t n = wcslen(h);
  for (int i = 0; i < g_linkCount; i++) {
    size_t d = wcslen(g_links[i]);
    if (n >= d && !wcscmp(h + n - d, g_links[i]) && (n == d || h[n - d - 1] == L'.')) return TRUE;
  }
  wchar_t file[MAX_PATH * 5];
  _snwprintf(file, MAX_PATH * 5 - 1, L"%ls\\allow\\%ls.txt", g_netDir, g_instId ? g_instId : L"");
  file[MAX_PATH * 5 - 1] = 0;
  static wchar_t *lines[MAX_LINES];
  int count = readLines(file, lines, MAX_LINES);
  return listHas(lines, count, h);
}

static DWORD WINAPI askAndOpen(LPVOID arg) {
  wchar_t *url = (wchar_t *)arg;
  char host[256];
  int port;
  static volatile LONG asking;
  // (one question at a time; the person has a minute)
  if (siteOf(url, host, 256, &port) && InterlockedExchange(&asking, 1) == 0) {
    GUID g;
    BOOL yes = FALSE;
    char id[1024], body[2048];
    size_t n = 0;
    char raw[512] = "";
    if (g_instId) WideCharToMultiByte(CP_UTF8, 0, g_instId, -1, raw, 512, NULL, NULL);
    raw[511] = 0;
    for (char *c = raw; *c && n + 2 < sizeof(id); c++) {
      if (*c == '"' || *c == '\\') id[n++] = '\\';
      id[n++] = *c;
    }
    id[n] = 0;
    if (SUCCEEDED(CoCreateGuid(&g))) {
      wchar_t base[MAX_PATH * 5], tmp[MAX_PATH * 5], req[MAX_PATH * 5], ans[MAX_PATH * 5];
      _snwprintf(base, MAX_PATH * 5 - 1, L"%ls\\ask\\%08lx%04x%04x", g_netDir, g.Data1, g.Data2, g.Data3);
      base[MAX_PATH * 5 - 1] = 0;
      _snwprintf(tmp, MAX_PATH * 5 - 1, L"%ls.req.tmp", base);
      _snwprintf(req, MAX_PATH * 5 - 1, L"%ls.req", base);
      _snwprintf(ans, MAX_PATH * 5 - 1, L"%ls.ans", base);
      tmp[MAX_PATH * 5 - 1] = req[MAX_PATH * 5 - 1] = ans[MAX_PATH * 5 - 1] = 0;
      _snprintf(body, sizeof(body) - 1, "{\"profile\":\"%s\",\"host\":\"%s\",\"port\":%d}", id, host, port);
      body[sizeof(body) - 1] = 0;
      HANDLE f = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
      DWORD put = 0;
      BOOL ok = f != INVALID_HANDLE_VALUE && WriteFile(f, body, (DWORD)strlen(body), &put, NULL);
      if (f != INVALID_HANDLE_VALUE) CloseHandle(f);
      if (ok && MoveFileExW(tmp, req, MOVEFILE_REPLACE_EXISTING)) {
        for (int i = 0; i < 240 && !g_gameDone && !yes; i++) {
          Sleep(250);
          HANDLE a = CreateFileW(ans, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
          if (a == INVALID_HANDLE_VALUE) continue;
          char said[17] = "";
          DWORD got = 0;
          if (ReadFile(a, said, 16, &got, NULL)) said[got] = 0;
          CloseHandle(a);
          yes = !strncmp(said, "once", 4) || !strncmp(said, "always", 6);
          break;
        }
      }
      DeleteFileW(tmp);
      DeleteFileW(req);
      DeleteFileW(ans);
    }
    InterlockedExchange(&asking, 0);
    if (yes) {
      CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
      openInFront(L"open", url, NULL, TRUE);
      say(L"Havi Hub sandbox: opened a link for the game.");
      CoUninitialize();
    }
  }
  free(url);
  return 0;
}

static void openLink(const wchar_t *url) {
  char host[256];
  int port;
  if (!g_net) {
    say(L"Havi Hub: this game has no network; a link it asked for was not opened.");
    return;
  }
  if (g_netGames && !(siteOf(url, host, 256, &port) && siteKnown(host))) {
    wchar_t *copy = _wcsdup(url);
    HANDLE t = copy ? CreateThread(NULL, 0, askAndOpen, copy, 0, NULL) : NULL;
    if (t) CloseHandle(t);
    else free(copy);
    return;
  }
  openInFront(L"open", url, NULL, FALSE);
  say(L"Havi Hub sandbox: opened a link for the game.");
}

// The game's variables are the profile's too, and one brought by someone else's
// can change where Windows finds the program that opens a file (SystemRoot…).
// Once the game has its own copy, this program goes back to the person's.
static void ownEnvironment(void) {
  // (these two first, from Windows itself: the rest is made from them)
  wchar_t win[MAX_PATH];
  UINT n = GetSystemWindowsDirectoryW(win, MAX_PATH);
  if (n > 2 && n < MAX_PATH) {
    SetEnvironmentVariableW(L"SystemRoot", win);
    win[2] = 0;
    SetEnvironmentVariableW(L"SystemDrive", win);
  }
  HANDLE token;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_DUPLICATE, &token)) return;
  LPVOID block = NULL;
  if (CreateEnvironmentBlock(&block, token, FALSE) && block) {
    SetEnvironmentStringsW((LPWCH)block);
    DestroyEnvironmentBlock(block);
  }
  CloseHandle(token);
}

// Windows' file manager looks at some files of a folder just to show it: the
// folder's own picture (desktop.ini) and shortcuts' icons. One on another
// computer would be asked for with the person's sign-in. A folder with a
// file like that, there or in one of its folders, isn't opened for the game.
static BOOL asksOutside(const wchar_t *file) {
  HANDLE h = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  if (h == INVALID_HANDLE_VALUE) return TRUE;
  static BYTE b[64 * 1024 + 1];
  DWORD got = 0;
  BOOL ok = ReadFile(h, b, sizeof(b), &got, NULL);
  CloseHandle(h);
  if (!ok || got == sizeof(b)) return TRUE;
  // (two slashes together, in a byte or two each letter: \\\\server, https://…)
  for (DWORD i = 0; i + 1 < got; i++) {
    if (b[i] != '\\' && b[i] != '/') continue;
    if (b[i + 1] == '\\' || b[i + 1] == '/') return TRUE;
    if (i + 2 < got && !b[i + 1] && (b[i + 2] == '\\' || b[i + 2] == '/')) return TRUE;
  }
  return FALSE;
}

static BOOL showsOutside(const wchar_t *dir, int depth) {
  wchar_t at[MAX_PATH * 4 + 8];
  if (wcslen(dir) > MAX_PATH * 3) return TRUE;
  _snwprintf(at, MAX_PATH * 4 + 7, L"%ls\\*", dir);
  at[MAX_PATH * 4 + 7] = 0;
  WIN32_FIND_DATAW f;
  HANDLE h = FindFirstFileW(at, &f);
  if (h == INVALID_HANDLE_VALUE) return depth == 0;
  BOOL bad = FALSE;
  int seen = 0;
  do {
    if (!wcscmp(f.cFileName, L".") || !wcscmp(f.cFileName, L"..")) continue;
    if (++seen > 20000) bad = TRUE;
    _snwprintf(at, MAX_PATH * 4 + 7, L"%ls\\%ls", dir, f.cFileName);
    at[MAX_PATH * 4 + 7] = 0;
    if (f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
      if (depth == 0 && !(f.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) bad = bad || showsOutside(at, 1);
      continue;
    }
    const wchar_t *dot = wcsrchr(f.cFileName, L'.');
    static const wchar_t *KINDS[] = {L".lnk", L".url", L".scf", L".library-ms", L".search-ms", L".searchconnector-ms", L".theme", L".website"};
    BOOL look = !_wcsicmp(f.cFileName, L"desktop.ini");
    for (size_t i = 0; dot && i < sizeof(KINDS) / sizeof(KINDS[0]); i++) look = look || !_wcsicmp(dot, KINDS[i]);
    if (look) bad = bad || asksOutside(at);
  } while (!bad && FindNextFileW(h, &f));
  FindClose(h);
  return bad;
}

static void openForGame(const wchar_t *uri) {
  if (!mayOpenNow()) return;
  while (*uri == L' ' || *uri == L'"') uri++;
  wchar_t v[4096];
  _snwprintf(v, 4095, L"%ls", uri);
  v[4095] = 0;
  size_t n = wcslen(v);
  while (n && (v[n - 1] == L' ' || v[n - 1] == L'"')) v[--n] = 0;
  if (startsWithI(v, L"http://") || startsWithI(v, L"https://")) {
    for (wchar_t *c = v; *c; c++)
      if (*c <= 32 || *c == L'"' || *c == 127) return;
    g_openTokens--;
    openLink(v);
    return;
  }
  wchar_t asked[MAX_PATH * 4], full[MAX_PATH * 4];
  if (!uriToPath(v, asked, MAX_PATH * 4)) return;
  // what is checked and opened is where the path really leads (a junction
  // or a link in the game folder can't lead somewhere else)
  // (shared for writing: the game keeps its log open while it plays; not
  // for deleting: the file can't be swapped while it is copied)
  DWORD attrs = GetFileAttributesW(asked);
  if (attrs == INVALID_FILE_ATTRIBUTES) return;
  DWORD share = FILE_SHARE_READ | FILE_SHARE_WRITE | ((attrs & FILE_ATTRIBUTE_DIRECTORY) ? FILE_SHARE_DELETE : 0);
  HANDLE h = CreateFileW(asked, GENERIC_READ, share, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
  if (h == INVALID_HANDLE_VALUE) return;
  BY_HANDLE_FILE_INFORMATION info;
  if (!GetFileInformationByHandle(h, &info) || !handlePath(h, full, MAX_PATH * 4)) {
    CloseHandle(h);
    return;
  }
  if (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
    CloseHandle(h);
    if (!mayOpenFolder(full)) return;
    g_openTokens--;
    if (showsOutside(full, 0)) {
      say(L"Havi Hub: %ls was not opened for the game: a file in it would make Windows look for a picture on another computer. Open it yourself if you put it there.", full);
      return;
    }
    openInFront(L"explore", full, full, FALSE);
    say(L"Havi Hub sandbox: opened %ls for the game.", full);
    return;
  }
  const wchar_t *name = wcsrchr(full, L'\\');
  name = name ? name + 1 : full;
  const wchar_t *dot = wcsrchr(name, L'.');
  BOOL picture = dot && _wcsicmp(dot, L".txt") && _wcsicmp(dot, L".log");
  wchar_t copy[MAX_PATH * 4];
  BOOL ok = insideDir(full, g_mcDir) && safeFileType(full) && viewCopy(h, name, picture, copy, MAX_PATH * 4);
  CloseHandle(h);
  if (!ok) return;
  g_openTokens--;
  openInFront(L"open", copy, NULL, FALSE);
  say(L"Havi Hub sandbox: opened %ls for the game.", full);
}

typedef LONG(NTAPI *QueryProcFn)(HANDLE, ULONG, PVOID, ULONG, PULONG);
typedef LONG(NTAPI *SuspendFn)(HANDLE);
typedef struct {
  USHORT Length, MaximumLength;
  PWSTR Buffer;
} UStr;

static void askToOpen(const wchar_t *what);

// A program the game started: what it asked to open, if it is one of those
static HANDLE g_job;  // the game's, and its children's
static void checkChild(DWORD pid) {
  HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SUSPEND_RESUME, FALSE, pid);
  if (!h) return;
  // (the number can be of another program by now)
  BOOL ours = FALSE;
  if (!IsProcessInJob(h, g_job, &ours) || !ours) {
    CloseHandle(h);
    return;
  }
  wchar_t image[MAX_PATH * 2];
  DWORD len = MAX_PATH * 2;
  if (!QueryFullProcessImageNameW(h, 0, image, &len)) {
    CloseHandle(h);
    return;
  }
  const wchar_t *base = wcsrchr(image, L'\\');
  base = base ? base + 1 : image;
  BOOL rundll = !_wcsicmp(base, L"rundll32.exe"), explorer = !_wcsicmp(base, L"explorer.exe");
  if (!rundll && !explorer) {
    CloseHandle(h);
    return;
  }
  static QueryProcFn query;
  if (!query) query = (QueryProcFn)(void *)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtQueryInformationProcess");
  BYTE buf[16384];
  ULONG got = 0;
  wchar_t *cmd = NULL;
  if (query && query(h, 60 /* ProcessCommandLineInformation */, buf, sizeof(buf) - 2, &got) == 0) {
    UStr *s = (UStr *)buf;
    if (s->Buffer && s->Length < sizeof(buf) - sizeof(UStr)) {
      cmd = (wchar_t *)calloc(s->Length / 2 + 1, sizeof(wchar_t));
      if (cmd) memcpy(cmd, s->Buffer, s->Length);
    }
  }
  wchar_t *what = NULL;
  LPWSTR *argv = NULL;
  if (cmd && rundll) {
    wchar_t *at = NULL;
    for (wchar_t *c = cmd; *c && !at; c++)
      if (startsWithI(c, L"FileProtocolHandler")) at = c + 19;
    if (at) what = at;
  } else if (cmd && explorer) {
    int argc = 0;
    argv = CommandLineToArgvW(cmd, &argc);
    // "/select,<file>" (some mods' "show in folder"), in one piece or in two:
    // the folder it is in
    wchar_t *sel = argv && argc > 1 && startsWithI(argv[1], L"/select,") ? argv[1] + 8 : NULL;
    if (sel && !*sel && argc == 3) sel = argv[2];
    else if (argc != 2) sel = NULL;
    if (sel) {
      wchar_t *end = wcsrchr(sel, L'\\');
      if (end) {
        end[end - sel == 2 ? 1 : 0] = 0;
        what = sel;
      }
    } else if (argv && argc == 2) what = argv[1];
  }
  if (what) {
    // (this can be told of the program while whoever starts it is still at it:
    // ended right now, the start itself would fail, and the mod would show an
    // error. It is held first, and does nothing meanwhile)
    static SuspendFn suspend;
    if (!suspend) suspend = (SuspendFn)(void *)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtSuspendProcess");
    if (suspend) suspend(h);
    Sleep(50);
    TerminateProcess(h, 0);
    askToOpen(what);
  }
  if (argv) LocalFree(argv);
  free(cmd);
  CloseHandle(h);
}


// ---------------------------------------------------------------- the game's log
// Since 26.3 Minecraft opens links and folders through SDL, which asks Windows
// from the game's own process: no program is started that checkChild could
// see, and Windows says no to an AppContainer. The game then writes in its log
//   [12:00:00] [IO-Worker-1/WARN]: Failed to open uri file:///C:/…/resourcepacks/: Couldn't open given URL.
// and that is what this program goes by. It opens them by the same rules
// (openForGame): what a mod could get by writing that line itself is no more
// than by starting rundll32.
#define MSG_OPEN 0x4848  // to the main loop, with the address (its to free)
static HANDLE g_port;    // the main loop's
static wchar_t g_mcReal[MAX_PATH * 4];

// a real path (handlePath) of the game folder, or of something in it
static BOOL insideGame(const wchar_t *full) {
  size_t n = wcslen(g_mcReal);
  return n && !_wcsnicmp(full, g_mcReal, n) && (full[n] == 0 || full[n] == L'\\');
}

// What follows `said` in a line of the game's log, or NULL: level, how it was
// written ("/WARN"). What the game itself says is right after its "[time]
// [thread/WARN]" (and the "[logger]" Forge adds). The same words further on are
// someone else's: the chat's, where anyone can write, or a server's reason to
// disconnect, which is in a line like that one too.
static char *saidByGame(char *line, const char *level, const char *said) {
  if (*line != '[') return NULL;
  char *who = strstr(line, "] [");
  char *end = who ? strchr(who + 3, ']') : NULL;
  size_t n = strlen(level);
  if (!end || (size_t)(end - who) < n + 4 || strncmp(end - n, level, n)) return NULL;
  char *at = end + 1;
  if (at[0] == ' ' && at[1] == '[') {
    at = strchr(at, ']');
    if (!at) return NULL;
    at++;
  }
  n = strlen(said);
  return strncmp(at, said, n) ? NULL : at + n;
}

// the address in a line of the game's log, or NULL (an address has no spaces)
static char *failedToOpen(char *line) {
  char *uri = saidByGame(line, "/WARN", ": Failed to open uri ");
  if (!uri) return NULL;
  size_t n = strcspn(uri, " \t\r\n");
  if (n && uri[n - 1] == ':') n--;
  if (!n || n > 4000) return NULL;
  uri[n] = 0;
  return uri;
}

// ---- full screen
// Since 26.3 Minecraft has two: a window without borders over the whole screen,
// and the "exclusive" one, for which it asks Windows to change the screen's
// mode, and Windows says no to an AppContainer:
//   [12:00:00] [Render thread/ERROR]: Couldn't enter fullscreen: ChangeDisplaySettingsEx() failed: …
// and the game stays in its window. Sodium turns that one on by itself the first
// time a profile opens. So this program, which is out of the sandbox, puts the
// game's window over the whole screen instead, which looks the same. The game
// goes on thinking it is in a window: F11 again says the same line, and the
// window goes back to where it was. (A mod that writes the line itself only
// gets what it can already do with its own window.)
typedef struct {
  HWND w;
  LONG_PTR style;
  RECT was;
  BOOL zoomed;  // it filled the desktop
} Covering;
static Covering g_covering;
static volatile LONG g_coverBusy;

static BOOL CALLBACK findGameWindow(HWND h, LPARAM lp) {
  DWORD pid = 0;
  RECT r, best;
  HWND *out = (HWND *)lp;
  GetWindowThreadProcessId(h, &pid);
  if (pid != g_gamePid || !isWindowToSee(h) || !GetWindowRect(h, &r)) return TRUE;
  if (!*out || (GetWindowRect(*out, &best) && (r.right - r.left) * (r.bottom - r.top) > (best.right - best.left) * (best.bottom - best.top))) *out = h;
  return TRUE;
}

static DWORD WINAPI coverScreen(LPVOID unused) {
  (void)unused;
  HMODULE u = GetModuleHandleW(L"user32.dll");
  SetThreadDpiFn setDpi = u ? (SetThreadDpiFn)(void *)GetProcAddress(u, "SetThreadDpiAwarenessContext") : NULL;
  if (setDpi) setDpi((void *)(INT_PTR)-4);
  // (the game puts its window back first; and as it starts there may be none yet)
  Sleep(150);
  HWND w = NULL;
  for (int i = 0; i < 100 && !g_gameDone; i++) {
    if (!gameWindowInFront(&w) || !isWindowToSee(w)) {
      w = NULL;
      EnumWindows(findGameWindow, (LPARAM)&w);
    }
    if (w) break;
    Sleep(100);
  }
  // (minimized while it was opening: when the person goes back to it, or the
  // place to go back to would be that of a minimized window, out of sight)
  while (w && IsIconic(w) && !g_gameDone) Sleep(100);
  MONITORINFO m;
  RECT r;
  ZeroMemory(&m, sizeof(m));
  m.cbSize = sizeof(m);
  if (w && GetWindowRect(w, &r) && GetMonitorInfoW(MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST), &m)) {
    BOOL covers = r.left <= m.rcMonitor.left && r.top <= m.rcMonitor.top && r.right >= m.rcMonitor.right && r.bottom >= m.rcMonitor.bottom;
    Covering *c = &g_covering;
    if (c->w == w && covers) {
      // (the screen it was in may be gone: then, in this one)
      if (!MonitorFromRect(&c->was, MONITOR_DEFAULTTONULL)) OffsetRect(&c->was, m.rcWork.left - c->was.left, m.rcWork.top - c->was.top);
      SetWindowLongPtrW(w, GWL_STYLE, c->style);
      SetWindowPos(w, NULL, c->was.left, c->was.top, c->was.right - c->was.left, c->was.bottom - c->was.top, SWP_FRAMECHANGED | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS);
      if (c->zoomed) {
        for (int i = 0; i < 20 && !(GetWindowRect(w, &r) && EqualRect(&r, &c->was)); i++) Sleep(50);
        ShowWindowAsync(w, SW_MAXIMIZE);
      }
      c->w = NULL;
      say(L"Havi Hub: the game is back in its window.");
    } else {
      // (one that fills the desktop goes back to its own size first, or Windows keeps it so)
      BOOL zoomed = IsZoomed(w);
      if (zoomed) {
        ShowWindowAsync(w, SW_RESTORE);
        for (int i = 0; i < 20 && IsZoomed(w); i++) Sleep(50);
        GetWindowRect(w, &r);
      }
      // (one that covered another screen, now unplugged, and was put in this one
      // by Windows has no title bar: what it had is already known)
      if (c->w != w || (GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION)) {
        c->was = r;
        c->style = GetWindowLongPtrW(w, GWL_STYLE);
        c->zoomed = zoomed;
      }
      c->w = w;
      SetWindowLongPtrW(w, GWL_STYLE, c->style & ~(LONG_PTR)(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU));
      SetWindowPos(w, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left, m.rcMonitor.bottom - m.rcMonitor.top, SWP_FRAMECHANGED | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS);
      say(L"Havi Hub: the game covers the whole screen, without changing its mode.");
    }
  }
  InterlockedExchange(&g_coverBusy, 0);
  return 0;
}

// Before 26.3 the game's full screen (GLFW) is the exclusive one too, but it
// covers the screen all the same when its mode can't be changed. Not when the
// screen it was in is gone (a monitor unplugged with the game open): its log says
//   [12:00:00] [Render thread/ERROR]: 65544: Win32: Failed to set video mode: …
// and its window ends with no size, or where there is no screen any more. It is
// put over the nearest one; F11 takes it out of there as always.
static BOOL CALLBACK findLost(HWND h, LPARAM lp) {
  DWORD pid = 0;
  wchar_t cls[16] = L"";
  GetWindowThreadProcessId(h, &pid);
  if (pid != g_gamePid || !IsWindowVisible(h) || GetWindow(h, GW_OWNER) || !GetClassNameW(h, cls, 16) || wcsncmp(cls, L"GLFW", 4)) return TRUE;
  *(HWND *)lp = h;
  return FALSE;
}

static DWORD WINAPI findScreen(LPVOID unused) {
  (void)unused;
  HMODULE u = GetModuleHandleW(L"user32.dll");
  SetThreadDpiFn setDpi = u ? (SetThreadDpiFn)(void *)GetProcAddress(u, "SetThreadDpiAwarenessContext") : NULL;
  if (setDpi) setDpi((void *)(INT_PTR)-4);
  Sleep(400);
  HWND w = NULL;
  RECT r;
  EnumWindows(findLost, (LPARAM)&w);
  if (w && !IsIconic(w) && GetWindowRect(w, &r) && (r.right - r.left < 64 || r.bottom - r.top < 64 || !MonitorFromRect(&r, MONITOR_DEFAULTTONULL))) {
    MONITORINFO m;
    ZeroMemory(&m, sizeof(m));
    m.cbSize = sizeof(m);
    if (GetMonitorInfoW(MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST), &m)) {
      SetWindowPos(w, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left, m.rcMonitor.bottom - m.rcMonitor.top, SWP_FRAMECHANGED | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS);
      say(L"Havi Hub: the game's window had no screen: it is over the nearest one now.");
    }
  }
  InterlockedExchange(&g_coverBusy, 0);
  return 0;
}

static BOOL lostItsScreen(char *line) { return saidByGame(line, "/ERROR", ": 65544: Win32: Failed to set video mode: ") != NULL; }

static BOOL refusedFullScreen(char *line) { return saidByGame(line, "/ERROR", ": Couldn't enter fullscreen: ") != NULL; }

// And a text of the server's with line breaks in it could make a whole line of
// its own: after one is disconnected, nothing is opened for a moment
#define QUIET_AFTER 3000
static ULONGLONG g_quietUntil;
// what the main loop has still to open (a mod can fill the log with them)
#define MAX_ASKED 16
static volatile LONG g_asked;

static void askToOpen(const wchar_t *what) {
  if (InterlockedIncrement(&g_asked) <= MAX_ASKED) {
    wchar_t *w = _wcsdup(what);
    if (w && PostQueuedCompletionStatus(g_port, MSG_OPEN, 0, (LPOVERLAPPED)w)) return;
    free(w);
  }
  InterlockedDecrement(&g_asked);
}

static void askedInLog(char *line) {
  if (strstr(line, "isconnect")) g_quietUntil = GetTickCount64() + QUIET_AFTER;
  if (GetTickCount64() < g_quietUntil) return;
  BOOL refused = refusedFullScreen(line);
  if (refused || lostItsScreen(line)) {
    // (one at a time: a second key before the first has been seen to is the same one)
    if (InterlockedExchange(&g_coverBusy, 1)) return;
    HANDLE t = CreateThread(NULL, 0, refused ? coverScreen : findScreen, NULL, 0, NULL);
    if (t) CloseHandle(t);
    else InterlockedExchange(&g_coverBusy, 0);
    return;
  }
  char *uri = failedToOpen(line);
  if (!uri) return;
  static wchar_t w[4096];  // (only watchLog comes here)
  if (MultiByteToWideChar(CP_UTF8, 0, uri, -1, w, 4096)) askToOpen(w);
}

// The programs the game starts, one by one as the job (its port) tells of them.
// On a thread of its own, which never waits for a window to open: Windows can
// take seconds to open a folder, and what a mod starts to show a file ends by
// itself in much less. By then nobody can read what it was asked.
static DWORD WINAPI watchPrograms(LPVOID port) {
  while (!g_gameDone) {
    DWORD msg = 0;
    ULONG_PTR key = 0;
    LPOVERLAPPED ov = NULL;
    if (!GetQueuedCompletionStatus((HANDLE)port, &msg, &key, &ov, 500)) continue;
    DWORD pid = (DWORD)(ULONG_PTR)ov;
    if (msg == JOB_OBJECT_MSG_NEW_PROCESS && pid != g_gamePid) checkChild(pid);
  }
  return 0;
}

// Until the game ends: what it asks to open, by one way or the other
static void openUntilEnd(HANDLE game) {
  for (;;) {
    DWORD msg = 0;
    ULONG_PTR key = 0;
    LPOVERLAPPED ov = NULL;
    if (GetQueuedCompletionStatus(g_port, &msg, &key, &ov, 500) && msg == MSG_OPEN) {
      openForGame((const wchar_t *)ov);
      free(ov);
      InterlockedDecrement(&g_asked);
    }
    if (WaitForSingleObject(game, 0) == WAIT_OBJECT_0) break;
  }
}

static DWORD WINAPI watchLog(LPVOID unused) {
  (void)unused;
  wchar_t file[MAX_PATH * 4 + 32];
  _snwprintf(file, MAX_PATH * 4 + 31, L"%ls\\logs\\latest.log", g_mcReal);
  file[MAX_PATH * 4 + 31] = 0;
  static char buf[128 * 1024];
  size_t kept = 0;  // the beginning of a line whose end isn't written yet
  LARGE_INTEGER at;
  at.QuadPart = 0;
  DWORD idHigh = 0, idLow = 0;
  BOOL first = TRUE;
  while (!g_gameDone) {
    HANDLE h = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    BY_HANDLE_FILE_INFORMATION fi;
    wchar_t full[MAX_PATH * 4];
    // (the game's own file, not a link to another one)
    if (h != INVALID_HANDLE_VALUE && GetFileInformationByHandle(h, &fi) && !(fi.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) && handlePath(h, full, MAX_PATH * 4) && insideGame(full)) {
      LARGE_INTEGER size;
      size.HighPart = (LONG)fi.nFileSizeHigh;
      size.LowPart = fi.nFileSizeLow;
      BOOL other = fi.nFileIndexHigh != idHigh || fi.nFileIndexLow != idLow;
      if (other || size.QuadPart < at.QuadPart) {
        // the log of an earlier game is not looked at; this one's, from its start
        at.QuadPart = first ? size.QuadPart : 0;
        kept = 0;
      }
      idHigh = fi.nFileIndexHigh;
      idLow = fi.nFileIndexLow;
      // (a mod that writes without end: only the last of it)
      if (size.QuadPart - at.QuadPart > 8 * 1024 * 1024) {
        at.QuadPart = size.QuadPart - 1024 * 1024;
        kept = 0;
      }
      while (at.QuadPart < size.QuadPart && SetFilePointerEx(h, at, NULL, FILE_BEGIN)) {
        DWORD got = 0;
        if (!ReadFile(h, buf + kept, (DWORD)(sizeof(buf) - 1 - kept), &got, NULL) || !got) break;
        at.QuadPart += got;
        size_t len = kept + got;
        for (size_t i = 0; i < len; i++)
          if (!buf[i]) buf[i] = ' ';
        buf[len] = 0;
        char *line = buf;
        for (char *end; (end = strchr(line, '\n')); line = end + 1) {
          *end = 0;
          askedInLog(line);
        }
        kept = len - (size_t)(line - buf);
        if (kept > 16 * 1024) kept = 0;  // (no address is that long)
        else memmove(buf, line, kept);
      }
      first = FALSE;
    } else if (h == INVALID_HANDLE_VALUE) {
      first = FALSE;
    }
    if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
    Sleep(250);
  }
  return 0;
}

// ---------------------------------------------------------------- arrivals, while the game is open
// What the person moves into the game's folder with the game open (a resource
// pack cut from Downloads and pasted in the folder the game has just opened)
// keeps the permissions of where it was, until the next start (sweep): the
// game would see it and not be able to read it. So the folder is watched, and
// what comes in is given to the game right away.
//
// The game is running meanwhile, and it may put links in the way: nothing is
// done by name. Each thing is opened (never through a link at its end), and
// only what that open file or folder is, and where it really is (inside the
// game folder), counts. The game can't bring in what it can't already use.
static int g_letIn;

static void letIn(const wchar_t *p, PSID sid, int depth, int *left) {
  if (depth > 32 || --*left < 0) return;
  HANDLE h = CreateFileW(p, READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  if (h == INVALID_HANDLE_VALUE) return;
  BY_HANDLE_FILE_INFORMATION fi;
  wchar_t *full = (wchar_t *)malloc(MAX_PATH * 4 * sizeof(wchar_t));
  BOOL dir = FALSE;
  // (a file with other names is one shared with other profiles: the next start sees to it)
  if (full && GetFileInformationByHandle(h, &fi) && !(fi.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) && handlePath(h, full, MAX_PATH * 4) && insideGame(full)) {
    dir = (fi.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    DWORD need = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE | FILE_GENERIC_WRITE | DELETE;
    PACL dacl = NULL;
    PSECURITY_DESCRIPTOR was = NULL;
    if ((dir || fi.nNumberOfLinks == 1) && GetSecurityInfo(h, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &was) == ERROR_SUCCESS) {
      if (aclAllows(dacl, sid, need)) {
        // the game made it, or it was given already, with everything in it
        dir = FALSE;
      } else if (dacl) {
        // the entry it would have inherited here, after the ones it has
        SECURITY_DESCRIPTOR_CONTROL control = 0, keep;
        DWORD revision = 0;
        GetSecurityDescriptorControl(was, &control, &revision);
        keep = control & (SE_DACL_PROTECTED | SE_DACL_AUTO_INHERITED);
        if (keep & SE_DACL_AUTO_INHERITED) keep |= SE_DACL_AUTO_INHERIT_REQ;
        DWORD size = dacl->AclSize + sizeof(ACCESS_ALLOWED_ACE) + GetLengthSid(sid);
        PACL next = (PACL)LocalAlloc(LPTR, size);
        SECURITY_DESCRIPTOR sd;
        BOOL ok = next && InitializeAcl(next, size, ACL_REVISION);
        for (DWORD i = 0; ok && i < dacl->AceCount; i++) {
          ACE_HEADER *ace;
          ok = GetAce(dacl, i, (LPVOID *)&ace) && AddAce(next, ACL_REVISION, MAXDWORD, ace, ace->AceSize);
        }
        DWORD flags = (dir ? OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE : 0) | (control & SE_DACL_PROTECTED ? 0 : INHERITED_ACE);
        ok = ok && AddAccessAllowedAceEx(next, ACL_REVISION, flags, need | (dir ? FILE_DELETE_CHILD : 0), sid);
        ok = ok && InitializeSecurityDescriptor(&sd, SECURITY_DESCRIPTOR_REVISION) && SetSecurityDescriptorDacl(&sd, TRUE, next, FALSE);
        ok = ok && SetSecurityDescriptorControl(&sd, SE_DACL_PROTECTED | SE_DACL_AUTO_INHERITED | SE_DACL_AUTO_INHERIT_REQ, keep);
        if (ok && SetKernelObjectSecurity(h, DACL_SECURITY_INFORMATION, &sd)) g_letIn++;
        else dir = FALSE;
        if (next) LocalFree(next);
      }
      LocalFree(was);
    }
  }
  // and what came inside a folder
  if (dir) {
    BYTE *list = (BYTE *)malloc(32 * 1024);
    FILE_INFO_BY_HANDLE_CLASS cls = FileFullDirectoryRestartInfo;
    while (list && *left > 0 && GetFileInformationByHandleEx(h, cls, list, 32 * 1024)) {
      cls = FileFullDirectoryInfo;
      for (FILE_FULL_DIR_INFO *e = (FILE_FULL_DIR_INFO *)list;;) {
        size_t n = e->FileNameLength / sizeof(wchar_t), dl = wcslen(full);
        BOOL dot = (n == 1 && e->FileName[0] == L'.') || (n == 2 && e->FileName[0] == L'.' && e->FileName[1] == L'.');
        wchar_t *one = dot ? NULL : (wchar_t *)calloc(dl + n + 2, sizeof(wchar_t));
        if (one) {
          memcpy(one, full, dl * sizeof(wchar_t));
          one[dl] = L'\\';
          memcpy(one + dl + 1, e->FileName, n * sizeof(wchar_t));
          letIn(one, sid, depth + 1, left);
          free(one);
        }
        if (!e->NextEntryOffset) break;
        e = (FILE_FULL_DIR_INFO *)((BYTE *)e + e->NextEntryOffset);
      }
    }
    free(list);
  }
  free(full);
  CloseHandle(h);
}

// Whether something new there is worth a look: the game makes and renames
// files in its worlds all the time, and those are its own. Of a world, only
// the world itself and its data packs.
static BOOL worthALook(const wchar_t *rel) {
  if (_wcsnicmp(rel, L"saves\\", 6)) return TRUE;
  const wchar_t *world = wcschr(rel + 6, L'\\');
  return !world || !_wcsnicmp(world + 1, L"datapacks\\", 10);
}

#define SETTLE 400

// (what comes from outside is "added"; "renamed" is what was here already)
static DWORD WINAPI watchArrivals(LPVOID arg) {
  PSID sid = (PSID)arg;
  HANDLE d = CreateFileW(g_mcReal, FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED, NULL);
  if (d == INVALID_HANDLE_VALUE) return 0;
  static DWORD buf[16 * 1024];  // (aligned as Windows wants it)
  OVERLAPPED ov;
  ZeroMemory(&ov, sizeof(ov));
  ov.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
  while (ov.hEvent && !g_gameDone) {
    ResetEvent(ov.hEvent);
    if (!ReadDirectoryChangesW(d, buf, sizeof(buf), TRUE, FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME, NULL, &ov, NULL)) break;
    DWORD got = 0;
    while (!g_gameDone && WaitForSingleObject(ov.hEvent, 500) == WAIT_TIMEOUT) {}
    if (g_gameDone) {
      CancelIo(d);
      GetOverlappedResult(d, &ov, &got, TRUE);
      break;
    }
    // (too many at once: Windows says so with nothing, and the next start sees to them)
    if (!GetOverlappedResult(d, &ov, &got, FALSE) || !got) continue;
    // Not at once: mods make a file or a folder and give it its real name right
    // after, and Windows refuses that while anyone has it, or what is in it, open.
    // (less than the second Minecraft takes to read its packs again)
    Sleep(SETTLE);
    g_letIn = 0;
    int left = 20000;
    for (FILE_NOTIFY_INFORMATION *e = (FILE_NOTIFY_INFORMATION *)buf;;) {
      size_t n = e->FileNameLength / sizeof(wchar_t), dl = wcslen(g_mcReal);
      wchar_t *one = e->Action == FILE_ACTION_ADDED ? (wchar_t *)calloc(dl + n + 2, sizeof(wchar_t)) : NULL;
      if (one) {
        memcpy(one, g_mcReal, dl * sizeof(wchar_t));
        one[dl] = L'\\';
        memcpy(one + dl + 1, e->FileName, n * sizeof(wchar_t));
        if (worthALook(one + dl + 1)) letIn(one, sid, 0, &left);
        free(one);
      }
      if (!e->NextEntryOffset) break;
      e = (FILE_NOTIFY_INFORMATION *)((BYTE *)e + e->NextEntryOffset);
    }
    if (g_letIn) say(L"Havi Hub sandbox: gave the game %d file(s) brought into its folder while it was open", g_letIn);
  }
  if (ov.hEvent) CloseHandle(ov.hEvent);
  CloseHandle(d);
  return 0;
}

// ---------------------------------------------------------------- the proxy
// The engine's launch lines (our standard input) to the game, with Havi Hub's
// proxy for Minecraft's own web requests before "launch" (not for the old
// games that start without Minecraft's Main: they don't know those options).
// The same as the Linux guard does (src/main/sandbox.js GUARD_PY).
typedef struct {
  HANDLE in, out;
  int port;
} Relay;

static BOOL writeAll(HANDLE h, const char *p, DWORD n) {
  while (n) {
    DWORD w = 0;
    if (!WriteFile(h, p, n, &w, NULL) || !w) return FALSE;
    p += w;
    n -= w;
  }
  return TRUE;
}

static DWORD WINAPI relayStdin(LPVOID arg) {
  Relay *r = (Relay *)arg;
  char chunk[65536];
  char *pending = NULL;
  size_t len = 0, cap = 0;
  BOOL legacy = FALSE, added = FALSE, ok = TRUE;
  char params[160];
  _snprintf(params, sizeof(params) - 1, "param --proxyHost\nparam 127.0.0.1\nparam --proxyPort\nparam %d\n", r->port);
  params[sizeof(params) - 1] = 0;
  for (;;) {
    DWORD got = 0;
    if (!ReadFile(r->in, chunk, sizeof(chunk), &got, NULL) || !got) break;
    if (len + got > cap) {
      size_t ncap = (len + got) * 2;
      char *n = (char *)realloc(pending, ncap);
      if (!n) break;
      pending = n;
      cap = ncap;
    }
    memcpy(pending + len, chunk, got);
    len += got;
    size_t start = 0;
    for (size_t i = 0; i < len && ok; i++) {
      if (pending[i] != '\n') continue;
      size_t end = i;
      if (end > start && pending[end - 1] == '\r') end--;
      size_t n = end - start;
      if (n == 15 && !memcmp(pending + start, "launcher legacy", 15)) legacy = TRUE;
      if (n == 6 && !memcmp(pending + start, "launch", 6) && !added && !legacy) {
        added = TRUE;
        ok = writeAll(r->out, params, (DWORD)strlen(params));
      }
      if (ok) ok = writeAll(r->out, pending + start, (DWORD)(i + 1 - start));
      start = i + 1;
    }
    memmove(pending, pending + start, len - start);
    len -= start;
    if (!ok) break;
  }
  if (ok && len) writeAll(r->out, pending, (DWORD)len);
  free(pending);
  CloseHandle(r->out);
  return 0;
}

// "--sids <name> <profile folder>...": each profile's AppContainer SID
// without web pages (the one the firewall's rules are for)
static int printSids(int argc, wchar_t **argv, int from) {
  if (from >= argc || wcslen(argv[from]) > 40) {
    say(L"Usage: havihub-sandbox.exe --sids <name> <profile folder>...");
    return 121;
  }
  wcscpy(g_name, argv[from]);
  HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
  for (int i = from + 1; i < argc; i++) {
    wchar_t name[64];
    containerName(argv[i], TRUE, name, 64);
    PSID sid = NULL;
    wchar_t *text = NULL;
    if (FAILED(DeriveAppContainerSidFromAppContainerName(name, &sid)) || !sid || !ConvertSidToStringSidW(sid, &text)) {
      say(L"Havi Hub sandbox: no SID for %ls", argv[i]);
      return 133;
    }
    wchar_t line[MAX_PATH * 4 + 200];
    _snwprintf(line, sizeof(line) / sizeof(line[0]) - 1, L"%ls\t%ls\n", argv[i], text);
    line[sizeof(line) / sizeof(line[0]) - 1] = 0;
    char u[(MAX_PATH * 4 + 200) * 3];
    int n = WideCharToMultiByte(CP_UTF8, 0, line, -1, u, sizeof(u), NULL, NULL);
    if (n > 1) writeAll(out, u, (DWORD)(n - 1));
    LocalFree(text);
    FreeSid(sid);
  }
  return 0;
}

// The uninstaller's (--forget): the folders given to every game (listed in
// shared.txt: Downloads, the ones the person added) lose the games' entry in
// their permissions. (The AppContainers themselves are deleted by the
// uninstaller; their entries in Havi Hub's own folders go with those.)
static int forget(const wchar_t *policy) {
  if (!readPolicy(policy)) return 0;  // never used: nothing given
  wchar_t sharedName[64];
  _snwprintf(sharedName, 63, L"%ls.Shared", g_name);
  sharedName[63] = 0;
  PSID shared = sharedCapability(sharedName);
  if (!shared) return 0;
  wchar_t listFile[MAX_PATH * 4];
  besidePolicy(policy, L"shared.txt", listFile, MAX_PATH * 4);
  wchar_t *lines[MAX_LINES + 1];
  int n = readLines(listFile, lines, MAX_LINES);
  int left = 0;
  for (int i = 0; i < n; i++)
    if (!revoke(lines[i], shared)) left++;
  if (!left) DeleteFileW(listFile);
  return left ? 1 : 0;
}

// ---------------------------------------------------------------- main
int WINAPI WinMain(HINSTANCE inst, HINSTANCE prev, LPSTR cmdLine, int show) {
  (void)inst;
  (void)prev;
  (void)cmdLine;
  (void)show;
  int argc = 0;
  LPWSTR *argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!argv) return 120;
  const wchar_t *policy = NULL;
  int first = -1;
  BOOL forgetting = FALSE;
  for (int i = 1; i < argc; i++) {
    if (!wcscmp(argv[i], L"--sids")) return printSids(argc, argv, i + 1);
    if (!wcscmp(argv[i], L"--forget")) forgetting = TRUE;
    else if (!wcscmp(argv[i], L"--policy") && i + 1 < argc) policy = argv[++i];
    else if (!wcscmp(argv[i], L"--")) {
      first = i + 1;
      break;
    }
  }
  if (forgetting && policy) return forget(policy);
  if (!policy || first < 0 || first >= argc) {
    say(L"Usage: havihub-sandbox.exe --policy <file> -- <program> [arguments...]");
    return 121;
  }
  if (!readPolicy(policy)) {
    say(L"Havi Hub sandbox: could not read %ls; the game was not started.", policy);
    return 122;
  }

  // profiles the person took out of the sandbox run as they are
  BOOL isolate = TRUE;
  BOOL useMic = FALSE;
  BOOL useCam = FALSE;
  wchar_t *instId = envCopy(L"INST_ID");
  if (instId) {
    for (int i = 0; i < g_offCount; i++)
      if (!wcscmp(instId, g_off[i])) isolate = FALSE;
    for (int i = 0; i < g_micCount; i++)
      if (!wcscmp(instId, g_mic[i])) useMic = TRUE;
    for (int i = 0; i < g_camCount; i++)
      if (!wcscmp(instId, g_cam[i])) useCam = TRUE;
    // the profile's own network, instead of the general one
    for (int i = 0; i < g_netOnCount; i++)
      if (!wcscmp(instId, g_netOn[i])) g_net = TRUE, g_netGames = FALSE;
    for (int i = 0; i < g_netGamesCount; i++)
      if (!wcscmp(instId, g_netGamesIds[i])) g_net = TRUE, g_netGames = TRUE;
    for (int i = 0; i < g_netOffCount; i++)
      if (!wcscmp(instId, g_netOff[i])) g_net = FALSE, g_netGames = FALSE;
  }
  // no web pages: only with Havi Hub's proxy for this profile (Minecraft's
  // own web requests go through it); never without it
  int proxyPort = 0;
  if (isolate && g_netGames) {
    for (int i = 0; i < g_proxyCount; i++)
      if (instId && !wcscmp(instId, g_proxyId[i])) proxyPort = g_proxyPort[i];
    if (!proxyPort) {
      say(L"Havi Hub: the game's proxy to Mojang and Microsoft isn't running (start the game from Havi Hub); the game was not started.");
      return 132;
    }
  }

  wchar_t *cmd = (wchar_t *)calloc(65536, sizeof(wchar_t));
  if (!cmd) return 123;
  for (int i = first; i < argc; i++) appendArg(cmd, 65536, argv[i]);

  PSID sid = NULL;
  wchar_t *env = NULL;
  SECURITY_CAPABILITIES caps;
  ZeroMemory(&caps, sizeof(caps));
  SID_AND_ATTRIBUTES capList[8]; // the folders, 3 for the network, the microphone, the camera
  PSID capSids[3] = {NULL, NULL, NULL};

  if (isolate) {
    wchar_t *instDir = envCopy(L"INST_DIR");
    wchar_t *mcDir = envCopy(L"INST_MC_DIR");
    if (!instDir || !mcDir) {
      say(L"Havi Hub sandbox: the profile's folders (INST_DIR, INST_MC_DIR) are missing; the game was not started.");
      return 124;
    }
    g_instDir = instDir;
    g_mcDir = mcDir;
    g_instId = instId;
    besidePolicy(policy, L"net", g_netDir, MAX_PATH * 4);
    wchar_t name[64];
    containerName(instDir, g_netGames, name, 64);
    wchar_t sharedName[64];
    _snwprintf(sharedName, 63, L"%ls.Shared", g_name);
    sharedName[63] = 0;
    PSID shared = sharedCapability(sharedName);
    if (!shared) {
      say(L"Havi Hub sandbox: this version of Windows can't give the game its folders (DeriveCapabilitySidsFromName); the game was not started.");
      return 131;
    }
    HRESULT hr = CreateAppContainerProfile(name, L"Havi Hub game", L"Minecraft started by Havi Hub, isolated from the rest of the computer", NULL, 0, &sid);
    if (hr == HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)) hr = DeriveAppContainerSidFromAppContainerName(name, &sid);
    if (FAILED(hr) || !sid) {
      say(L"Havi Hub sandbox: could not create the AppContainer (0x%08lx); the game was not started.", (unsigned long)hr);
      return 125;
    }
    // one start at a time changes the permissions and the lists
    HANDLE lock = CreateMutexW(NULL, FALSE, L"Local\\HaviHub.GameSandbox.Permissions");
    if (lock) WaitForSingleObject(lock, 30000);
    wchar_t listFile[MAX_PATH * 4];
    besidePolicy(policy, L"containers.txt", listFile, MAX_PATH * 4);
    {
      wchar_t *lines[MAX_LINES + 1];
      int n = readLines(listFile, lines, MAX_LINES);
      if (!listHas(lines, n, name)) {
        lines[n++] = name;
        writeLines(listFile, lines, n);
      }
    }
    // when each folder was last checked for files brought in from elsewhere
    besidePolicy(policy, L"checked-2.txt", g_checkedFile, MAX_PATH * 4);
    g_checkedCount = readLines(g_checkedFile, g_checked, MAX_LINES);
    // the profile read-only, its game folder read-write: this profile only
    BOOL ok = grant(instDir, sid, FALSE);
    CreateDirectoryW(mcDir, NULL);
    ok = grant(mcDir, sid, TRUE) && ok;
    if (!ok) {
      if (lock) ReleaseMutex(lock);
      say(L"Havi Hub sandbox: the game could not be given access to its profile; it was not started.");
      return 126;
    }
    sweep(instDir, sid, name, FALSE, mcDir);
    sweep(mcDir, sid, name, TRUE, NULL);
    // what every game may use: first take back what is no longer allowed
    besidePolicy(policy, L"shared.txt", listFile, MAX_PATH * 4);
    {
      wchar_t *before[MAX_LINES + 1];
      int nb = readLines(listFile, before, MAX_LINES);
      wchar_t *now[MAX_LINES + MAX_PATHS + 1];
      int nn = 0;
      for (int i = 0; i < nb; i++) {
        BOOL still = FALSE;
        for (int k = 0; k < g_grantCount; k++)
          if (!_wcsicmp(before[i], g_grants[k].path)) still = TRUE;
        if (!still && !revoke(before[i], shared)) now[nn++] = before[i];  // tried again next time
      }
      for (int k = 0; k < g_grantCount; k++)
        if (!listHas(now, nn, g_grants[k].path)) now[nn++] = g_grants[k].path;
      if (!writeLines(listFile, now, nn)) say(L"Havi Hub sandbox: could not write %ls", listFile);
    }
    wchar_t home[MAX_PATH * 4];
    const wchar_t *javaExe = NULL;
    for (int i = first; i < argc && !javaExe; i++)
      if (javaHome(argv[i], home, MAX_PATH * 4)) javaExe = argv[i];
    if (!javaExe) {
      wchar_t *ij = envCopy(L"INST_JAVA");
      if (ij && javaHome(ij, home, MAX_PATH * 4)) javaExe = ij;
    }
    // Java inside Program Files is readable by every AppContainer already;
    // a Java is never taken back (another game may be running with it)
    if (javaExe && grant(home, shared, FALSE)) sweep(home, shared, L"shared", FALSE, NULL);
    for (int i = 0; i < g_grantCount; i++) {
      if (g_grants[i].write) CreateDirectoryW(g_grants[i].path, NULL);
      if (grant(g_grants[i].path, shared, g_grants[i].write)) sweep(g_grants[i].path, shared, L"shared", g_grants[i].write, NULL);
    }
    if (!writeLines(g_checkedFile, g_checked, g_checkedCount)) say(L"Havi Hub sandbox: could not write %ls", g_checkedFile);
    // and the names on the way to each of them
    listParents(mcDir, shared);
    readyDialogs(policy, name, instDir, sid, shared);
    if (javaExe) listParents(home, shared);
    for (int i = 0; i < g_grantCount; i++) listParents(g_grants[i].path, shared);
    // its own folder (temporary files, app data), and the names on the way to
    // it too: the game is told its app data and temporary folders are there,
    // and mods take their real path (FancyMenu does, looking for .minecraft,
    // and shows none of its images if it can't)
    wchar_t *sidText = NULL;
    PWSTR acFolder = NULL;
    BOOL found = ConvertSidToStringSidW(sid, &sidText) && SUCCEEDED(GetAppContainerFolderPath(sidText, &acFolder)) && acFolder;
    if (found) {
      wchar_t own[MAX_PATH * 4];
      _snwprintf(own, MAX_PATH * 4 - 1, L"%ls", acFolder);
      own[MAX_PATH * 4 - 1] = 0;
      wchar_t *slash = wcsrchr(own, L'\\');
      if (slash) {
        *slash = 0;  // Packages\<its name>: the folder Windows made for it
        listOnly(own, sid);
        listParents(own, shared);
      }
    }
    if (lock) {
      ReleaseMutex(lock);
      CloseHandle(lock);
    }
    if (!found) {
      say(L"Havi Hub sandbox: could not find the AppContainer's folder; the game was not started.");
      return 127;
    }
    env = makeEnv(acFolder);

    // the folders every game may use, and the network: the internet and the
    // local network (servers, LAN worlds)
    DWORD n = 0;
    capList[n].Sid = shared;
    capList[n].Attributes = SE_GROUP_ENABLED;
    n++;
    if (g_net) {
      const wchar_t *wanted[] = {L"S-1-15-3-1", L"S-1-15-3-2", L"S-1-15-3-3"};
      for (int i = 0; i < 3; i++) {
        if (ConvertStringSidToSidW(wanted[i], &capSids[i])) {
          capList[n].Sid = capSids[i];
          capList[n].Attributes = SE_GROUP_ENABLED;
          n++;
        }
      }
    }
    // the microphone, only for a profile given it (by the person, or a
    // verified voice chat mod: Simple Voice Chat, Plasmo Voice): Windows lets
    // an AppContainer record only with this capability (and still asks the
    // person, in Privacy → Microphone)
    PSID mic = useMic ? sharedCapability(L"microphone") : NULL;
    if (mic) {
      capList[n].Sid = mic;
      capList[n].Attributes = SE_GROUP_ENABLED;
      n++;
    }
    // the camera, only for a profile the person gave it (webcam capability;
    // Windows still asks, in Privacy → Camera)
    PSID cam = useCam ? sharedCapability(L"webcam") : NULL;
    if (cam) {
      capList[n].Sid = cam;
      capList[n].Attributes = SE_GROUP_ENABLED;
      n++;
    }
    caps.AppContainerSid = sid;
    caps.Capabilities = n ? capList : NULL;
    caps.CapabilityCount = n;
  }

  // the engine's pipes (the game's log, and how the engine hands the game its
  // settings), and no other handle
  HANDLE std[3] = {GetStdHandle(STD_INPUT_HANDLE), GetStdHandle(STD_OUTPUT_HANDLE), GetStdHandle(STD_ERROR_HANDLE)};
  // without web pages, the settings go through relayStdin, which adds the proxy
  static Relay relay;
  HANDLE relayThread = NULL;
  if (proxyPort) {
    HANDLE rd = NULL, wr = NULL;
    if (!std[0] || std[0] == INVALID_HANDLE_VALUE || !CreatePipe(&rd, &wr, NULL, 0)) {
      say(L"Havi Hub: the game's settings could not be passed on (%lu); the game was not started.", GetLastError());
      return 134;
    }
    relay.in = std[0];
    relay.out = wr;
    relay.port = proxyPort;
    std[0] = rd;
  }
  HANDLE list[3];
  int listCount = 0;
  for (int i = 0; i < 3; i++) {
    HANDLE h = std[i];
    if (!h || h == INVALID_HANDLE_VALUE) continue;
    BOOL dup = FALSE;
    for (int j = 0; j < listCount; j++)
      if (list[j] == h) dup = TRUE;
    if (dup) continue;
    if (!SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) continue;
    list[listCount++] = h;
  }

  SIZE_T attrSize = 0;
  InitializeProcThreadAttributeList(NULL, 2, 0, &attrSize);
  LPPROC_THREAD_ATTRIBUTE_LIST attrs = (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attrSize);
  if (!attrs || !InitializeProcThreadAttributeList(attrs, 2, 0, &attrSize)) return 128;
  if (isolate && !UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &caps, sizeof(caps), NULL, NULL)) {
    say(L"Havi Hub sandbox: could not prepare the AppContainer (%lu); the game was not started.", GetLastError());
    return 129;
  }
  if (listCount) UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, list, listCount * sizeof(HANDLE), NULL, NULL);

  STARTUPINFOEXW si;
  ZeroMemory(&si, sizeof(si));
  si.StartupInfo.cb = sizeof(si);
  si.lpAttributeList = attrs;
  if (listCount) {
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = std[0];
    si.StartupInfo.hStdOutput = std[1];
    si.StartupInfo.hStdError = std[2];
  }

  // the game ends with this program: the engine stops the game by ending it
  HANDLE job = CreateJobObjectW(NULL, NULL);
  HANDLE port = NULL;
  g_job = job;
  if (job) {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim;
    ZeroMemory(&lim, sizeof(lim));
    lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (isolate && g_limits) limitJob(job, &lim, argc, argv, first);
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof(lim)) && (lim.BasicLimitInformation.LimitFlags & ~JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)) {
      // (the limits refused: the game still ends with this program)
      say(L"Havi Hub: the game's limits could not be set (%lu).", GetLastError());
      lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
      SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof(lim));
    }
    // the programs the game starts are announced here (see checkChild)
    if (isolate) {
      port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 1);
      JOBOBJECT_ASSOCIATE_COMPLETION_PORT acp;
      acp.CompletionKey = job;
      acp.CompletionPort = port;
      if (port && !SetInformationJobObject(job, JobObjectAssociateCompletionPortInformation, &acp, sizeof(acp))) {
        CloseHandle(port);
        port = NULL;
      }
    }
  }

  PROCESS_INFORMATION pi;
  ZeroMemory(&pi, sizeof(pi));
  DWORD flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | (env ? CREATE_UNICODE_ENVIRONMENT : 0);
  if (!CreateProcessW(NULL, cmd, NULL, NULL, listCount ? TRUE : FALSE, flags, env, NULL, &si.StartupInfo, &pi)) {
    say(L"Havi Hub sandbox: could not start %ls (%lu).", argv[first], GetLastError());
    return 130;
  }
  // The game has its folder by now: this program moves to Windows' own, and
  // what it opens later (openForGame) starts there
  wchar_t sys[MAX_PATH];
  UINT sysLen = GetSystemDirectoryW(sys, MAX_PATH);
  if (sysLen && sysLen < MAX_PATH) SetCurrentDirectoryW(sys);
  if (isolate) ownEnvironment();
  if (job) AssignProcessToJobObject(job, pi.hProcess);
  if (isolate) say(L"Havi Hub: the game runs in a sandbox (AppContainer).");
  if (proxyPort) {
    // (the game has its end of the pipe now: ours goes)
    CloseHandle(std[0]);
    relayThread = CreateThread(NULL, 0, relayStdin, &relay, 0, NULL);
    say(L"Havi Hub: the game reaches servers and LAN games but no web pages; Minecraft's own (sign-in, skins, Realms) goes only to Mojang and Microsoft.");
  }
  // where the game folder really is, before the game can change anything
  BOOL watching = isolate && realPath(g_mcDir, g_mcReal, MAX_PATH * 4);
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  HANDLE keeper = NULL, logWatch = NULL, arrivals = NULL, programs = NULL, dialogs = NULL;
  if (isolate) {
    g_gamePid = pi.dwProcessId;
    g_port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 1);
    if (g_port && port) programs = CreateThread(NULL, 0, watchPrograms, port, 0, NULL);
    if (watching) {
      if (g_port) logWatch = CreateThread(NULL, 0, watchLog, NULL, 0, NULL);
      arrivals = CreateThread(NULL, 0, watchArrivals, sid, 0, NULL);
    }
    sweepViews();
    keeper = CreateThread(NULL, 0, keepPointer, NULL, 0, NULL);
    dialogs = CreateThread(NULL, 0, watchDialogs, NULL, 0, NULL);
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  }
  if (g_port) openUntilEnd(pi.hProcess);
  else WaitForSingleObject(pi.hProcess, INFINITE);
  InterlockedExchange(&g_gameDone, 1);
  if (g_givenDir[0]) emptyGiven();
  if (relayThread) CloseHandle(relayThread);
  HANDLE own[] = {keeper, logWatch, arrivals, programs, dialogs};
  for (int i = 0; i < 5; i++) {
    if (!own[i]) continue;
    WaitForSingleObject(own[i], 1000);
    CloseHandle(own[i]);
  }
  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  CloseHandle(pi.hProcess);
  return (int)code;
}
