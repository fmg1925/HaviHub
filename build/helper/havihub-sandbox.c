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
// Besides those folders the game gets its profile folder (INST_DIR) read-only,
// its game folder (INST_MC_DIR) read-write and its Java read-only. Access is
// given with an entry for the AppContainer in each folder's permissions
// (inherited by everything inside). The engine's standard input and output
// go to Java as they are, and the game ends with this program (job object).
// If the sandbox can't be made, the game is not started.
//
// Build (from Linux or Windows): python -m ziglang cc -target x86_64-windows-gnu -Os -s
//   havihub-sandbox.c -o havihub-sandbox.exe -luserenv -ladvapi32 -lshell32
//   -Wl,--subsystem,windows        (see scripts/build-helper.mjs)
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <shellapi.h>
#include <userenv.h>
#include <wchar.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>

#define MAX_PATHS 64
#define MAX_OFF 256

typedef struct {
  wchar_t *path;
  BOOL write;
} Grant;

static Grant g_grants[MAX_PATHS];
static int g_grantCount;
static wchar_t *g_off[MAX_OFF];
static int g_offCount;
static wchar_t g_name[128] = L"HaviHub.GameSandbox";
static BOOL g_net = TRUE;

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

// ---------------------------------------------------------------- policy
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
      if (!wcscmp(line, L"name") && *v && wcslen(v) < 100) wcscpy(g_name, v);
      else if (!wcscmp(line, L"net")) g_net = (*v == L'1');
      else if (!wcscmp(line, L"ro")) addGrant(v, FALSE);
      else if (!wcscmp(line, L"rw")) addGrant(v, TRUE);
      else if (!wcscmp(line, L"off") && g_offCount < MAX_OFF) g_off[g_offCount++] = dupw(v, wcslen(v));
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
    if ((a->Mask & mask) != mask) continue;
    if (ace->AceFlags & INHERIT_ONLY_ACE) continue;
    return TRUE;
  }
  return FALSE;
}

// Gives the AppContainer access to a folder (and everything in it) or a file.
// force: apply it again even if the folder has it, so files moved in from
// elsewhere (which keep the permissions of where they came from) get it too.
static BOOL grant(const wchar_t *p, PSID sid, BOOL write, BOOL force) {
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
  if (!force && hasAce(dacl, sid, mask)) {
    LocalFree(sd);
    return TRUE;
  }
  EXPLICIT_ACCESSW ea;
  ZeroMemory(&ea, sizeof(ea));
  ea.grfAccessPermissions = mask;
  ea.grfAccessMode = GRANT_ACCESS;
  ea.grfInheritance = dir ? SUB_CONTAINERS_AND_OBJECTS_INHERIT : NO_INHERITANCE;
  ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
  ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
  ea.Trustee.ptstrName = (LPWSTR)sid;
  PACL next = NULL;
  r = SetEntriesInAclW(1, &ea, dacl, &next);
  if (r == ERROR_SUCCESS) r = SetNamedSecurityInfoW((LPWSTR)p, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, next, NULL);
  if (next) LocalFree(next);
  LocalFree(sd);
  if (r != ERROR_SUCCESS) {
    say(L"Havi Hub sandbox: could not give the game access to %ls (%lu)", p, r);
    return FALSE;
  }
  return TRUE;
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
// Our environment, with the temporary and app data folders moved to ones the
// AppContainer can write (the person's own are closed to it).
static wchar_t *makeEnv(const wchar_t *acFolder) {
  wchar_t *cur = GetEnvironmentStringsW();
  size_t total = 0;
  for (wchar_t *e = cur; *e; e += wcslen(e) + 1) total += wcslen(e) + 1;
  size_t cap = total + 4 * (wcslen(acFolder) + 64) + 1;
  wchar_t *env = (wchar_t *)calloc(cap, sizeof(wchar_t));
  if (!env) return NULL;
  wchar_t *o = env;
  static const wchar_t *moved[] = {L"TMP=", L"TEMP=", L"APPDATA=", L"LOCALAPPDATA="};
  for (wchar_t *e = cur; *e; e += wcslen(e) + 1) {
    BOOL skip = FALSE;
    for (int i = 0; i < 4; i++)
      if (!_wcsnicmp(e, moved[i], wcslen(moved[i]))) skip = TRUE;
    if (skip) continue;
    wcscpy(o, e);
    o += wcslen(e) + 1;
  }
  FreeEnvironmentStringsW(cur);
  const wchar_t *sub[] = {L"Temp", L"Temp", L"Roaming", L"Local"};
  for (int i = 0; i < 4; i++) {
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
  for (int i = 1; i < argc; i++) {
    if (!wcscmp(argv[i], L"--policy") && i + 1 < argc) policy = argv[++i];
    else if (!wcscmp(argv[i], L"--")) {
      first = i + 1;
      break;
    }
  }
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
  wchar_t *instId = envCopy(L"INST_ID");
  if (instId)
    for (int i = 0; i < g_offCount; i++)
      if (!wcscmp(instId, g_off[i])) isolate = FALSE;

  wchar_t *cmd = (wchar_t *)calloc(65536, sizeof(wchar_t));
  if (!cmd) return 123;
  for (int i = first; i < argc; i++) appendArg(cmd, 65536, argv[i]);

  PSID sid = NULL;
  wchar_t *env = NULL;
  SECURITY_CAPABILITIES caps;
  ZeroMemory(&caps, sizeof(caps));
  SID_AND_ATTRIBUTES capList[3];
  PSID capSids[3] = {NULL, NULL, NULL};

  if (isolate) {
    wchar_t *instDir = envCopy(L"INST_DIR");
    wchar_t *mcDir = envCopy(L"INST_MC_DIR");
    if (!instDir || !mcDir) {
      say(L"Havi Hub sandbox: the profile's folders (INST_DIR, INST_MC_DIR) are missing; the game was not started.");
      return 124;
    }
    HRESULT hr = CreateAppContainerProfile(g_name, L"Havi Hub game", L"Minecraft started by Havi Hub, isolated from the rest of the computer", NULL, 0, &sid);
    if (hr == HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)) hr = DeriveAppContainerSidFromAppContainerName(g_name, &sid);
    if (FAILED(hr) || !sid) {
      say(L"Havi Hub sandbox: could not create the AppContainer (0x%08lx); the game was not started.", (unsigned long)hr);
      return 125;
    }
    // the profile read-only, its game folder read-write (again at every
    // start: files put there from other folders need it), Java read-only
    BOOL ok = grant(instDir, sid, FALSE, FALSE);
    CreateDirectoryW(mcDir, NULL);
    ok = grant(mcDir, sid, TRUE, TRUE) && ok;
    if (!ok) {
      say(L"Havi Hub sandbox: the game could not be given access to its profile; it was not started.");
      return 126;
    }
    wchar_t home[MAX_PATH * 4];
    const wchar_t *javaExe = NULL;
    for (int i = first; i < argc && !javaExe; i++)
      if (javaHome(argv[i], home, MAX_PATH * 4)) javaExe = argv[i];
    if (!javaExe) {
      wchar_t *ij = envCopy(L"INST_JAVA");
      if (ij && javaHome(ij, home, MAX_PATH * 4)) javaExe = ij;
    }
    // Java inside Program Files is readable by every AppContainer already
    if (javaExe) grant(home, sid, FALSE, FALSE);
    for (int i = 0; i < g_grantCount; i++) {
      if (g_grants[i].write) CreateDirectoryW(g_grants[i].path, NULL);
      grant(g_grants[i].path, sid, g_grants[i].write, FALSE);
    }

    // its own folder (temporary files, app data)
    wchar_t *sidText = NULL;
    PWSTR acFolder = NULL;
    if (!ConvertSidToStringSidW(sid, &sidText) || FAILED(GetAppContainerFolderPath(sidText, &acFolder)) || !acFolder) {
      say(L"Havi Hub sandbox: could not find the AppContainer's folder; the game was not started.");
      return 127;
    }
    env = makeEnv(acFolder);

    // network: the internet and the local network (servers, LAN worlds)
    DWORD n = 0;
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
    caps.AppContainerSid = sid;
    caps.Capabilities = n ? capList : NULL;
    caps.CapabilityCount = n;
  }

  // the engine's pipes (the game's log, and how the engine hands the game its
  // settings), and no other handle
  HANDLE std[3] = {GetStdHandle(STD_INPUT_HANDLE), GetStdHandle(STD_OUTPUT_HANDLE), GetStdHandle(STD_ERROR_HANDLE)};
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
  if (job) {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim;
    ZeroMemory(&lim, sizeof(lim));
    lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof(lim));
  }

  PROCESS_INFORMATION pi;
  ZeroMemory(&pi, sizeof(pi));
  DWORD flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | (env ? CREATE_UNICODE_ENVIRONMENT : 0);
  if (!CreateProcessW(NULL, cmd, NULL, NULL, listCount ? TRUE : FALSE, flags, env, NULL, &si.StartupInfo, &pi)) {
    say(L"Havi Hub sandbox: could not start %ls (%lu).", argv[first], GetLastError());
    return 130;
  }
  if (job) AssignProcessToJobObject(job, pi.hProcess);
  if (isolate) say(L"Havi Hub: the game runs in a sandbox (AppContainer %ls).", g_name);
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  CloseHandle(pi.hProcess);
  return (int)code;
}
