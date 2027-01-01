// Unit test for the launch lines relay of havihub-sandbox.c (a game without
// web pages gets Havi Hub's proxy) and for the paths a game asks to open:
// runs under Wine or Windows
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <shellapi.h>
// what opens a window on the desktop: here it only takes its time, and is noted
static HINSTANCE WINAPI slowShell(HWND w, LPCWSTR verb, LPCWSTR what, LPCWSTR args, LPCWSTR dir, INT show);
#define ShellExecuteW slowShell
// Three things are different in Wine: it tells whether a program is in a job only
// to who may ask everything of it, and a program that has only just been made
// has no name for some milliseconds, and it doesn't tell a program's command
// line: here it is what checkBusy starts, for as long as that is running
static BOOL inWine(void) {
  return GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "wine_get_version") != NULL;
}
static HANDLE WINAPI openAny(DWORD access, BOOL inherit, DWORD pid) {
  return OpenProcess(inWine() ? access | PROCESS_QUERY_INFORMATION : access, inherit, pid);
}
static BOOL WINAPI nameOf(HANDLE h, DWORD how, LPWSTR name, PDWORD len) {
  DWORD room = *len;
  BOOL ok = QueryFullProcessImageNameW(h, how, name, len);
  for (int i = 0; !ok && inWine() && i < 20; i++) {
    Sleep(10);
    *len = room;
    ok = QueryFullProcessImageNameW(h, how, name, len);
  }
  return ok;
}
static wchar_t g_wineCmd[MAX_PATH * 4];
static LONG NTAPI wineQuery(HANDLE h, ULONG what, PVOID buf, ULONG size, PULONG got) {
  DWORD code = 0;
  struct {
    USHORT Length, MaximumLength;
    PWSTR Buffer;
  } *s = buf;
  size_t n = wcslen(g_wineCmd) * 2;
  if (what != 60 || !GetExitCodeProcess(h, &code) || code != STILL_ACTIVE || size < sizeof(*s) + n) return -1;
  s->Length = s->MaximumLength = (USHORT)n;
  s->Buffer = (PWSTR)(s + 1);
  memcpy(s->Buffer, g_wineCmd, n);
  *got = (ULONG)(sizeof(*s) + n);
  return 0;
}
static FARPROC WINAPI procOf(HMODULE m, LPCSTR name) {
  if (inWine() && !strcmp(name, "NtQueryInformationProcess")) return (FARPROC)(void *)wineQuery;
  return GetProcAddress(m, name);
}
#define GetProcAddress procOf
#define OpenProcess openAny
#define QueryFullProcessImageNameW nameOf
#define wmain hh_real_wmain
#include "../havihub-sandbox.c"
#undef wmain
#include <stdio.h>

static int fails;

// what the game reads, when the engine writes `in` in pieces of `step` bytes
static void check(const char *in, size_t step, const char *expect, const char *what) {
  HANDLE inRd, inWr, outRd, outWr;
  CreatePipe(&inRd, &inWr, NULL, 0);
  CreatePipe(&outRd, &outWr, NULL, 0);
  Relay r = {inRd, outWr, 51234};
  HANDLE t = CreateThread(NULL, 0, relayStdin, &r, 0, NULL);
  size_t n = strlen(in);
  for (size_t i = 0; i < n; i += step) {
    DWORD w;
    WriteFile(inWr, in + i, (DWORD)(n - i < step ? n - i : step), &w, NULL);
    Sleep(1);
  }
  CloseHandle(inWr);
  static char got[8192];
  size_t len = 0;
  DWORD rd;
  while (ReadFile(outRd, got + len, (DWORD)(sizeof(got) - 1 - len), &rd, NULL) && rd) len += rd;
  got[len] = 0;
  WaitForSingleObject(t, 2000);
  BOOL ok = strcmp(got, expect) == 0;
  if (!ok) fails++;
  printf("%s %s\n", ok ? "ok  " : "FAIL", what);
  if (!ok) printf("---- got\n%s\n---- expected\n%s\n", got, expect);
  CloseHandle(inRd);
  CloseHandle(outRd);
}

// the folder or file a game asks to open, as a Windows path (NULL: refused)
static void checkPath(const wchar_t *uri, const wchar_t *expect, const char *what) {
  wchar_t got[MAX_PATH * 4] = L"";
  BOOL ok = uriToPath(uri, got, MAX_PATH * 4) ? expect && !wcscmp(got, expect) : !expect;
  if (!ok) fails++;
  printf("%s %s\n", ok ? "ok  " : "FAIL", what);
}

static void expect(BOOL ok, const char *what) {
  if (!ok) fails++;
  printf("%s %s\n", ok ? "ok  " : "FAIL", what);
}

// the address in a line of the game's log (NULL: none)
static void checkLog(const char *line, const char *uri, const char *what) {
  char copy[512];
  strncpy(copy, line, 511);
  copy[511] = 0;
  char *got = failedToOpen(copy);
  expect(uri ? got && !strcmp(got, uri) : !got, what);
}

// whether a line says that the game's own full screen was refused
static void checkLost(const char *line, BOOL lost, const char *what) {
  char copy[512];
  strncpy(copy, line, 511);
  copy[511] = 0;
  expect(lostItsScreen(copy) == lost, what);
}

static void checkFull(const char *line, BOOL refused, const char *what) {
  char copy[512];
  strncpy(copy, line, 511);
  copy[511] = 0;
  expect(refusedFullScreen(copy) == refused, what);
}

// the site of an address (NULL: not a plain one), and whether it opens unasked
static void checkSite(const wchar_t *url, const char *site, BOOL known, const char *what) {
  char host[256] = "";
  int port = 0;
  BOOL ok = siteOf(url, host, 256, &port);
  expect(site ? ok && !strcmp(host, site) && siteKnown(host) == known : !ok, what);
}

static void asked(const char *line) {
  char copy[512];
  strncpy(copy, line, 511);
  copy[511] = 0;
  askedInLog(copy);
}

// what the log can put in the queue of things to open
static void checkAsked(void) {
  g_port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 1);
  const char *line = "[12:00:00] [a/WARN]: Failed to open uri https://a.b: x";
  asked("[12:00:00] [Render thread/WARN]: Client disconnected with reason: bye");
  asked(line);
  expect(g_asked == 0, "nothing is opened right after a server disconnects");
  g_quietUntil = 0;
  for (int i = 0; i < 100; i++) asked(line);
  expect(g_asked == MAX_ASKED, "a log full of them leaves only a few waiting");
  g_asked = 0;
}

static void put(const wchar_t *file, const void *data, DWORD n) {
  HANDLE h = CreateFileW(file, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
  DWORD w;
  WriteFile(h, data, n, &w, NULL);
  CloseHandle(h);
}

static void checkFolders(void) {
  wchar_t dir[MAX_PATH], sub[MAX_PATH + 32], ini[MAX_PATH + 64];
  GetTempPathW(MAX_PATH - 40, dir);
  wcscat(dir, L"hh-relay-test");
  _snwprintf(sub, MAX_PATH + 32, L"%ls\\pack", dir);
  _snwprintf(ini, MAX_PATH + 64, L"%ls\\desktop.ini", sub);
  CreateDirectoryW(dir, NULL);
  CreateDirectoryW(sub, NULL);
  DeleteFileW(ini);
  expect(!showsOutside(dir, 0), "an ordinary folder is opened");
  const char *mine = "[.ShellClassInfo]\r\nLocalizedResourceName=@%SystemRoot%\\system32\\shell32.dll,-21787\r\n";
  put(ini, mine, (DWORD)strlen(mine));
  expect(!showsOutside(dir, 0), "with Windows' own desktop.ini too");
  const char *evil = "[.ShellClassInfo]\r\nIconResource=\\\\evil.example\\s\\i.ico,0\r\n";
  put(ini, evil, (DWORD)strlen(evil));
  expect(showsOutside(dir, 0), "not one whose picture is on another computer");
  const wchar_t *wide = L"IconResource=\\\\evil.example\\s\\i.ico";
  put(ini, wide, (DWORD)(wcslen(wide) * 2));
  expect(showsOutside(dir, 0), "nor written with two bytes each letter");
  SID_IDENTIFIER_AUTHORITY world = {SECURITY_WORLD_SID_AUTHORITY};
  PSID everyone;
  AllocateAndInitializeSid(&world, 1, 0, 0, 0, 0, 0, 0, 0, 0, &everyone);
  expect(!revoke(L"Q:\\no such disk\\x", everyone), "a folder on a disk that isn't connected is still to be taken back");
  DeleteFileW(ini);
  RemoveDirectoryW(sub);
  expect(revoke(sub, everyone), "one that was deleted isn't");
  RemoveDirectoryW(dir);
}

// a permission with conditions, that a game left in its folder, doesn't stay in a shared file
static void checkShared(void) {
  wchar_t file[MAX_PATH];
  GetTempPathW(MAX_PATH - 40, file);
  wcscat(file, L"hh-relay-shared.jar");
  put(file, "x", 1);
  PSID a = NULL, b = NULL;
  ConvertStringSidToSidW(L"S-1-15-2-1-2-3-4-5-6-7", &a);
  ConvertStringSidToSidW(L"S-1-15-2-9-2-3-4-5-6-7", &b);
  static BYTE room[2048];
  PACL acl = (PACL)room;
  InitializeAcl(acl, sizeof(room), ACL_REVISION);
  AddAccessAllowedAce(acl, ACL_REVISION, FILE_ALL_ACCESS, a);
  BYTE ace[256];
  ZeroMemory(ace, sizeof(ace));
  ACCESS_ALLOWED_ACE *c = (ACCESS_ALLOWED_ACE *)ace;
  c->Header.AceType = ACCESS_ALLOWED_CALLBACK_ACE_TYPE;
  c->Header.AceSize = (WORD)(sizeof(ACCESS_ALLOWED_ACE) - sizeof(DWORD) + GetLengthSid(a));
  c->Mask = FILE_ALL_ACCESS;
  CopySid(GetLengthSid(a), (PSID)&c->SidStart, a);
  AddAce(acl, ACL_REVISION, MAXDWORD, ace, c->Header.AceSize);
  TOKEN_USER *me = NULL;
  HANDLE token;
  DWORD n = 0;
  OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token);
  GetTokenInformation(token, TokenUser, NULL, 0, &n);
  me = (TOKEN_USER *)malloc(n);
  GetTokenInformation(token, TokenUser, me, n, &n);
  AddAccessAllowedAce(acl, ACL_REVISION, FILE_ALL_ACCESS, me->User.Sid);
  SetNamedSecurityInfoW(file, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, NULL, NULL, acl, NULL);
  int did = readOnlyShared(file, b);
  PACL now = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  GetNamedSecurityInfoW(file, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &now, NULL, &sd);
  BOOL writes = FALSE;
  for (DWORD i = 0; now && i < now->AceCount; i++) {
    ACE_HEADER *h;
    GetAce(now, i, (LPVOID *)&h);
    if (h->AceType != ACCESS_ALLOWED_ACE_TYPE) writes = TRUE;
    else if (isAppSid((PSID) & ((ACCESS_ALLOWED_ACE *)h)->SidStart) && (((ACCESS_ALLOWED_ACE *)h)->Mask & ANY_WRITE)) writes = TRUE;
  }
  expect(did == 2 && !writes, "a shared file is only read by every game, however its permission is written");
  DeleteFileW(file);
}

// a file brought into the game's folder, with a path longer than Windows' usual 260
static void checkLong(void) {
  wchar_t base[MAX_PATH], deep[MAX_PATH * 3], file[MAX_PATH * 3];
  GetTempPathW(MAX_PATH - 40, base);
  wcscat(base, L"hh-relay-long");
  CreateDirectoryW(base, NULL);
  _snwprintf(deep, MAX_PATH * 3 - 1, L"\\\\?\\%ls", base);
  for (int i = 0; i < 4; i++) {
    wcscat(deep, L"\\a folder with a name of fifty letters, more or less..x");
    CreateDirectoryW(deep, NULL);
  }
  _snwprintf(file, MAX_PATH * 3 - 1, L"%ls\\pack brought from somewhere else, that the game has to read.zip", deep);
  PSID game = NULL;
  ConvertStringSidToSidW(L"S-1-15-2-1-2-3-4-5-6-7", &game);
  grant(base, game, TRUE);
  put(file, "x", 1);
  // (what it has from where it was: nothing for the game, and it inherits nothing)
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  ConvertStringSecurityDescriptorToSecurityDescriptorW(L"D:P(A;;FA;;;WD)", 1, &sd, NULL);
  BOOL has, def;
  GetSecurityDescriptorDacl(sd, &has, &dacl, &def);
  SetNamedSecurityInfoW(file, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, NULL, NULL, dacl, NULL);
  LocalFree(sd);
  Sweep w;
  ZeroMemory(&w, sizeof(w));
  w.sid = game;
  w.need = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE | FILE_GENERIC_WRITE | DELETE;
  sweepDir(base, &w, FALSE, 0);
  dacl = NULL;
  GetNamedSecurityInfoW(file, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd);
  printf("(%d given, %d not, %d letters)\n", w.fixed, w.missing, (int)wcslen(file));
  // (in Wine nothing inherits)
  expect(inWine() ? dacl != NULL : !w.missing && aclAllows(dacl, game, w.need), "a file with a very long path is given to the game too");
  LocalFree(sd);
  DeleteFileW(file);
  for (int i = 0; i < 4; i++) {
    RemoveDirectoryW(deep);
    *wcsrchr(deep, L'\\') = 0;
  }
  RemoveDirectoryW(base);
}

static BOOL has(const wchar_t *env, const wchar_t *name) {
  for (; *env; env += wcslen(env) + 1)
    if (startsWithI(env, name) && env[wcslen(name)] == L'=') return TRUE;
  return FALSE;
}
// what the game's environment doesn't have: the person's keys for other services
static void checkSecrets(void) {
  const wchar_t *secret[] = {L"GITHUB_TOKEN", L"Aws_Profile", L"MY_API_KEY", L"DB_PASSWORD", L"PROXY_AUTH", L"npm_config_x"}, *plain[] = {L"AUTHOR", L"HH_PLAIN", L"INST_ID"};
  for (int i = 0; i < 6; i++) SetEnvironmentVariableW(secret[i], L"x");
  for (int i = 0; i < 3; i++) SetEnvironmentVariableW(plain[i], L"x");
  wchar_t tmp[MAX_PATH];
  GetTempPathW(MAX_PATH - 1, tmp);
  wchar_t *env = makeEnv(tmp);
  BOOL none = TRUE, all = TRUE;
  for (int i = 0; i < 6; i++) none = none && !has(env, secret[i]);
  for (int i = 0; i < 3; i++) all = all && has(env, plain[i]);
  expect(none && !has(env, L"GITHUB_TOKEN"), "the game doesn't get the person's keys for other services");
  expect(all && has(env, L"TEMP") && has(env, L"SystemRoot"), "and gets everything else");
  free(env);
}

// a folder with no list of permissions is everyone's: it goes on being so
static void checkOpenFolder(void) {
  wchar_t dir[MAX_PATH];
  GetTempPathW(MAX_PATH - 40, dir);
  wcscat(dir, L"hh-relay-open");
  CreateDirectoryW(dir, NULL);
  SECURITY_DESCRIPTOR none;
  InitializeSecurityDescriptor(&none, SECURITY_DESCRIPTOR_REVISION);
  SetSecurityDescriptorDacl(&none, TRUE, NULL, FALSE);
  SetFileSecurityW(dir, DACL_SECURITY_INFORMATION, &none);
  PSID game = NULL, world = NULL;
  ConvertStringSidToSidW(L"S-1-15-2-1-2-3-4-5-6-7", &game);
  ConvertStringSidToSidW(L"S-1-1-0", &world);
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  GetNamedSecurityInfoW(dir, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd);
  BOOL open = !dacl;
  LocalFree(sd);
  expect(grant(dir, game, TRUE), "a folder open to everyone is given to the game");
  GetNamedSecurityInfoW(dir, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd);
  if (open) expect(!dacl || aclAllows(dacl, world, FILE_ALL_ACCESS), "and isn't closed to the person");
  else printf("(no such folders here)\n");
  LocalFree(sd);
  RemoveDirectoryW(dir);
}

static wchar_t g_shown[8][MAX_PATH * 4];
static int g_shownCount;
static HINSTANCE WINAPI slowShell(HWND w, LPCWSTR verb, LPCWSTR what, LPCWSTR args, LPCWSTR dir, INT show) {
  (void)w, (void)verb, (void)args, (void)dir, (void)show;
  if (g_shownCount < 8) _snwprintf(g_shown[g_shownCount++], MAX_PATH * 4 - 1, L"%ls", what);
  Sleep(2000);  // (Windows' file manager, the first time it is opened)
  return (HINSTANCE)42;
}
static BOOL shown(const wchar_t *name) {
  for (int i = 0; i < g_shownCount; i++) {
    const wchar_t *base = wcsrchr(g_shown[i], L'\\');
    if (base && !_wcsicmp(base + 1, name)) return TRUE;
  }
  return FALSE;
}

// This same program as the game (it starts the file manager to show a file, as
// a mod does, and stays) and as that file manager (it ends by itself right
// away, as Windows' own does in the sandbox). -1: neither of them
static int playPart(void) {
  int argc = 0;
  wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (argc > 1 && startsWithI(argv[1], L"/select,")) {
    Sleep(300);
    return 0;
  }
  if (argc < 3 || wcscmp(argv[1], L"--as-game")) return -1;
  Sleep(500);  // (the folder it asked for is being opened by now)
  wchar_t cmd[MAX_PATH * 4];
  _snwprintf(cmd, MAX_PATH * 4 - 1, L"\"%ls\\explorer.exe\" /select, \"%ls\\config\\mod.json\"", argv[2], argv[2]);
  cmd[MAX_PATH * 4 - 1] = 0;
  STARTUPINFOW si;
  PROCESS_INFORMATION pi;
  ZeroMemory(&si, sizeof(si));
  si.cb = sizeof(si);
  if (CreateProcessW(NULL, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
  }
  Sleep(6000);
  return 0;
}

// a file a mod wants to show, while Windows is still busy opening another folder
static void checkBusy(void) {
  wchar_t dir[MAX_PATH], p[MAX_PATH + 64], self[MAX_PATH], cmd[MAX_PATH * 4];
  GetTempPathW(MAX_PATH - 40, dir);
  wcscat(dir, L"hh-relay-busy");
  CreateDirectoryW(dir, NULL);
  const wchar_t *subs[] = {L"config", L"resourcepacks"};
  for (int i = 0; i < 2; i++) {
    _snwprintf(p, MAX_PATH + 63, L"%ls\\%ls", dir, subs[i]);
    CreateDirectoryW(p, NULL);
  }
  GetModuleFileNameW(NULL, self, MAX_PATH);
  wchar_t manager[MAX_PATH + 64];
  _snwprintf(manager, MAX_PATH + 63, L"%ls\\explorer.exe", dir);
  CopyFileW(self, manager, FALSE);
  realPath(dir, g_mcReal, MAX_PATH * 4);
  static wchar_t mc[MAX_PATH * 4];
  wcscpy(mc, g_mcReal);
  g_mcDir = mc;
  g_asked = 0;
  g_openTokens = 5;

  HANDLE job = CreateJobObjectW(NULL, NULL), port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 1);
  JOBOBJECT_ASSOCIATE_COMPLETION_PORT acp = {job, port};
  SetInformationJobObject(job, JobObjectAssociateCompletionPortInformation, &acp, sizeof(acp));
  _snwprintf(g_wineCmd, MAX_PATH * 4 - 1, L"explorer.exe /select, \"%ls\\config\\mod.json\"", dir);
  g_job = job;
  g_port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, NULL, 0, 1);
  _snwprintf(cmd, MAX_PATH * 4 - 1, L"\"%ls\" --as-game \"%ls\"", self, dir);
  STARTUPINFOW si;
  PROCESS_INFORMATION pi;
  ZeroMemory(&si, sizeof(si));
  si.cb = sizeof(si);
  CreateProcessW(NULL, cmd, NULL, NULL, FALSE, CREATE_SUSPENDED, NULL, NULL, &si, &pi);
  AssignProcessToJobObject(job, pi.hProcess);
  g_quietUntil = 0;
  char uri[MAX_PATH * 4], line[MAX_PATH * 5];
  WideCharToMultiByte(CP_UTF8, 0, dir, -1, uri, sizeof(uri), NULL, NULL);
  for (char *c = uri; *c; c++)
    if (*c == '\\') *c = '/';
  snprintf(line, sizeof(line), "[12:00:00] [a/WARN]: Failed to open uri file:///%s/resourcepacks/: x", uri);
  askedInLog(line);
  ResumeThread(pi.hThread);
  g_gamePid = pi.dwProcessId;
  HANDLE programs = CreateThread(NULL, 0, watchPrograms, port, 0, NULL);
  openUntilEnd(pi.hProcess);
  InterlockedExchange(&g_gameDone, 1);
  expect(WaitForSingleObject(programs, 1000) == WAIT_OBJECT_0, "whoever looks at the programs it starts ends with it");
  InterlockedExchange(&g_gameDone, 0);
  CloseHandle(programs);
  expect(shown(L"resourcepacks"), "the folder the game asked for in its log is opened");
  expect(shown(L"config"), "and, while Windows is still at it, that of a file a mod wants to show");
  expect(g_shownCount == 2 && g_asked == 0, "each of them once, and nothing is left waiting");
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  CloseHandle(job);
  Sleep(200);
  DeleteFileW(manager);
  for (int i = 0; i < 2; i++) {
    _snwprintf(p, MAX_PATH + 63, L"%ls\\%ls", dir, subs[i]);
    RemoveDirectoryW(p);
  }
  RemoveDirectoryW(dir);
}

static void checkEnvironment(void) {
  SetEnvironmentVariableW(L"SystemRoot", L"C:\\evil");
  SetEnvironmentVariableW(L"DOTNET_STARTUP_HOOKS", L"C:\\evil\\x.dll");
  ownEnvironment();
  wchar_t v[MAX_PATH] = L"", sys[MAX_PATH];
  GetEnvironmentVariableW(L"SystemRoot", v, MAX_PATH);
  GetSystemWindowsDirectoryW(sys, MAX_PATH);
  expect(!_wcsicmp(v, sys) && !GetEnvironmentVariableW(L"DOTNET_STARTUP_HOOKS", v, MAX_PATH), "what is opened for a game goes by the person's own variables");
}

// the question over a mod's "save as": only the one about a folder of the person's
static void checkDialogs(void) {
  PWSTR p = NULL;
  SHFILEINFOW fi;
  ZeroMemory(&fi, sizeof(fi));
  SHGetKnownFolderPath(&HH_DESKTOP, KF_FLAG_DONT_VERIFY, NULL, &p);
  const wchar_t *leaf = p ? wcsrchr(p, L'\\') : NULL;
  expect(leaf && ownFolderName(leaf + 1), "the desktop is known by its name");
  // (Wine: only if the folder is there)
  if (SHGetFileInfoW(p, 0, &fi, sizeof(fi), SHGFI_DISPLAYNAME)) expect(ownFolderName(fi.szDisplayName), "and by the one Windows shows");
  expect(!ownFolderName(L"Confirm Save As") && !ownFolderName(L"Confirmar Guardar como") && !ownFolderName(L"minecraft") && !ownFolderName(L""), "any other question is the person's to answer");
  CoTaskMemFree(p);
}

static void checkPointer(void) {
  Pointer p;
  ZeroMemory(&p, sizeof(p));
  POINT mid = {500, 400}, near_ = {530, 400}, far_ = {600, 400};
  expect(pointerNow(&p, FALSE, TRUE, mid, 0) == POINTER_MIDDLE, "GLFW: a hidden pointer goes back to the middle");
  expect(pointerNow(&p, FALSE, FALSE, mid, 0) == POINTER_FREE, "and one that is seen is let go");
  expect(pointerNow(&p, TRUE, TRUE, mid, 0) == POINTER_INSIDE && pointerNow(&p, TRUE, TRUE, near_, 1000) == POINTER_INSIDE, "SDL, a menu used with the keyboard: the mouse can move");
  expect(pointerNow(&p, TRUE, FALSE, near_, 1010) == POINTER_FREE, "until the game shows the pointer again");
  expect(pointerNow(&p, TRUE, TRUE, mid, 2000) == POINTER_INSIDE && pointerNow(&p, TRUE, TRUE, far_, 2010) == POINTER_INSIDE && pointerNow(&p, TRUE, TRUE, far_, 2170) == POINTER_MIDDLE, "SDL, playing: it went far and is still hidden, so it goes back to the middle");
  expect(pointerNow(&p, TRUE, TRUE, mid, 2180) == POINTER_MIDDLE, "and stays so while it plays");
}

// a folder's window, told by its title: with its name or its path, in any language
static void checkFront(void) {
  expect(titleIsFolder(L"resourcepacks", L"resourcepacks") && titleIsFolder(L"resourcepacks - Explorador de archivos", L"resourcepacks") && titleIsFolder(L"resourcepacks and 2 more tabs - File Explorer", L"resourcepacks") && titleIsFolder(L"C:\\a b\\minecraft\\resourcepacks", L"resourcepacks"), "the window of a folder that was already open is known by its title");
  expect(!titleIsFolder(L"minecraft - Explorer", L"resourcepacks") && !titleIsFolder(L"my resourcepacks2", L"resourcepacks") && !titleIsFolder(L"x", L""), "and not another one");
}

// ---- the game's window over the whole screen, with one of this program's own
static HWND g_win;
static DWORD WINAPI windowThread(LPVOID style) {
  WNDCLASSW c;
  ZeroMemory(&c, sizeof(c));
  c.lpfnWndProc = DefWindowProcW;
  c.hInstance = GetModuleHandleW(NULL);
  c.lpszClassName = L"SDL_app";
  RegisterClassW(&c);
  g_win = CreateWindowExW(0, c.lpszClassName, L"Minecraft", (DWORD)(ULONG_PTR)style | WS_VISIBLE, 100, 90, 800, 500, NULL, NULL, c.hInstance, NULL);
  MSG m;
  while (GetMessageW(&m, NULL, 0, 0) > 0) DispatchMessageW(&m);
  return 0;
}
static BOOL covers(HWND w) {
  MONITORINFO m;
  RECT r;
  m.cbSize = sizeof(m);
  GetMonitorInfoW(MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST), &m);
  GetWindowRect(w, &r);
  return EqualRect(&r, &m.rcMonitor);
}
static BOOL hasTitle(HWND w) { return (GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION) == WS_CAPTION; }
static void fullScreenKey(void) {
  coverScreen(NULL);
  Sleep(300);
}
static void checkCover(void) {
  g_gamePid = GetCurrentProcessId();
  HANDLE t = CreateThread(NULL, 0, windowThread, (LPVOID)(ULONG_PTR)WS_OVERLAPPEDWINDOW, 0, NULL);
  while (!g_win) Sleep(20);
  Sleep(300);
  RECT was, now;
  GetWindowRect(g_win, &was);
  fullScreenKey();
  expect(covers(g_win) && !hasTitle(g_win), "the game covers the whole screen, with no title bar");
  fullScreenKey();
  GetWindowRect(g_win, &now);
  expect(EqualRect(&was, &now) && hasTitle(g_win), "and goes back to its window, where it was");

  // the screen it was in goes: Windows puts it in another one, of another size
  fullScreenKey();
  SetWindowPos(g_win, NULL, 50, 50, 700, 400, SWP_NOZORDER);
  fullScreenKey();
  expect(covers(g_win), "in another screen, the key covers that one");
  g_covering.was.left -= 20000, g_covering.was.right -= 20000;
  fullScreenKey();
  GetWindowRect(g_win, &now);
  expect(hasTitle(g_win), "and then its window has its title bar again");
  expect(MonitorFromRect(&now, MONITOR_DEFAULTTONULL) != NULL, "and it is in a screen that is there");

  // full screen asked for while the person has it minimized (it was still opening)
  ShowWindow(g_win, SW_MINIMIZE);
  Sleep(300);
  HANDLE c = CreateThread(NULL, 0, coverScreen, NULL, 0, NULL);
  Sleep(1000);
  expect(IsIconic(g_win), "minimized, it stays so");
  ShowWindow(g_win, SW_RESTORE);
  WaitForSingleObject(c, 5000);
  CloseHandle(c);
  Sleep(300);
  expect(covers(g_win), "and covers the screen when the person goes back to it");
  fullScreenKey();
  GetWindowRect(g_win, &now);
  expect(hasTitle(g_win) && MonitorFromRect(&now, MONITOR_DEFAULTTONULL) != NULL && now.right - now.left > 300, "from there too, back to a window that can be seen");

  // maximized: so again afterwards
  ShowWindow(g_win, SW_MAXIMIZE);
  Sleep(300);
  fullScreenKey();
  expect(covers(g_win) && !hasTitle(g_win), "a maximized window covers the whole screen too");
  fullScreenKey();
  expect(IsZoomed(g_win) && hasTitle(g_win), "and is maximized again afterwards");

  // (before 26.3, GLFW) a game left with no size, or out of every screen
  WNDCLASSW k;
  ZeroMemory(&k, sizeof(k));
  k.lpfnWndProc = DefWindowProcW;
  k.hInstance = GetModuleHandleW(NULL);
  k.lpszClassName = L"GLFW30";
  RegisterClassW(&k);
  HWND old = CreateWindowExW(0, k.lpszClassName, L"Minecraft 1.21.1", WS_POPUP | WS_VISIBLE, 100, 100, 0, 0, NULL, NULL, k.hInstance, NULL);
  findScreen(NULL);
  expect(covers(old), "a window left with no size covers the nearest screen");
  SetWindowPos(old, NULL, -20000, 0, 800, 600, SWP_NOZORDER);
  findScreen(NULL);
  expect(covers(old), "and one out of every screen too");
  SetWindowPos(old, NULL, 200, 100, 600, 400, SWP_NOZORDER);
  findScreen(NULL);
  expect(!covers(old), "one that is seen is left alone");
  DestroyWindow(old);
  PostMessageW(g_win, WM_CLOSE, 0, 0);
  Sleep(200);
  PostThreadMessageW(GetThreadId(t), WM_QUIT, 0, 0);
  WaitForSingleObject(t, 1000);
  CloseHandle(t);
}

// a dialog of the game's, see-through until it is known what it is for
static HWND g_dlg[2];
static DWORD WINAPI dialogThread(LPVOID unused) {
  (void)unused;
  WNDCLASSW c;
  ZeroMemory(&c, sizeof(c));
  c.lpfnWndProc = DefWindowProcW;
  c.hInstance = GetModuleHandleW(NULL);
  c.lpszClassName = L"DUIViewWndClassName";
  RegisterClassW(&c);
  for (int i = 0; i < 2; i++) {
    HWND h = CreateWindowExW(0, L"#32770", L"Open", WS_POPUP | WS_CAPTION | WS_VISIBLE, 50 + 60 * i, 50, 300, 200, NULL, NULL, c.hInstance, NULL);
    CreateWindowExW(0, c.lpszClassName, L"", WS_CHILD | WS_VISIBLE, 0, 0, 50, 50, h, NULL, c.hInstance, NULL);
    g_dlg[i] = h;
    // (the person goes back to the first one: the second is under it)
    if (i) SetWindowPos(g_dlg[0], HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
    for (int k = 0; k < 20; k++) {
      MSG m;
      while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
      Sleep(10);
    }
  }
  MSG m;
  while (GetMessageW(&m, NULL, 0, 0) > 0) DispatchMessageW(&m);
  return 0;
}
static BOOL seen(HWND h) {
  BYTE alpha = 0;
  return !(GetWindowLongPtrW(h, GWL_EXSTYLE) & WS_EX_LAYERED) || (GetLayeredWindowAttributes(h, NULL, &alpha, NULL) && alpha == 255);
}
static void checkVeil(void) {
  g_gamePid = GetCurrentProcessId();
  g_dialogs = TRUE;
  HANDLE w = CreateThread(NULL, 0, watchDialogs, NULL, 0, NULL);
  HANDLE t = CreateThread(NULL, 0, dialogThread, NULL, 0, NULL);
  while (!g_dlg[0]) Sleep(5);
  Sleep(120);
  expect(!seen(g_dlg[0]), "a file dialog of the game's isn't seen until it is known what it is for");
  Sleep(2500);
  expect(seen(g_dlg[0]) && seen(g_dlg[1]), "one that stays the game's own is, and another one opened meanwhile");
  InterlockedExchange(&g_gameDone, 1);
  WaitForSingleObject(w, 2000);
  InterlockedExchange(&g_gameDone, 0);
  PostThreadMessageW(GetThreadId(t), WM_QUIT, 0, 0);
  WaitForSingleObject(t, 1000);
  CloseHandle(w);
  CloseHandle(t);
}

int main(void) {
  int part = playPart();
  if (part >= 0) return part;
  setvbuf(stdout, NULL, _IONBF, 0);
  checkBusy();
  checkEnvironment();
  checkDialogs();
  checkPointer();
  checkFront();
  checkCover();
  checkVeil();
  checkLost("[02:19:33] [Render thread/ERROR]: 65544: Win32: Failed to set video mode: Graphics mode failed", TRUE, "a game whose screen is gone is known by its log");
  checkLost("[02:19:33] [Render thread/INFO]: [CHAT] <a> 65544: Win32: Failed to set video mode: x", FALSE, "not by the chat");
  checkFull("[04:40:23] [Render thread/ERROR]: Couldn't enter fullscreen: ChangeDisplaySettingsEx() failed: DISP_CHANGE_FAILED", TRUE, "a full screen that Windows refused is known by the game's log");
  checkFull("[04:40:23] [Render thread/ERROR] [minecraft/Window]: Couldn't enter fullscreen: x", TRUE, "also with Forge's logger in the line");
  checkFull("[04:40:23] [Render thread/INFO]: [CHAT] <a> Couldn't enter fullscreen: x", FALSE, "not one that someone writes in the chat");
  checkFull("[04:40:23] [Render thread/WARN]: Client disconnected: Couldn't enter fullscreen: x", FALSE, "nor a server's");
  checkLog("[12:00:00] [IO-Worker-1/WARN]: Failed to open uri file:///C:/a%20b/resourcepacks/: Couldn't open given URL.", "file:///C:/a%20b/resourcepacks/", "a folder the game could not open is read from its log");
  checkLog("[27Dec2026 12:00:00.123] [IO-Worker-1/WARN] [com.mojang.blaze3d.Blaze3D/]: Failed to open uri https://a.b/c?d=e:f: x", "https://a.b/c?d=e:f", "also as Forge writes it");
  checkLog("[12:00:00] [Render thread/INFO]: [CHAT] <x> [a/WARN]: Failed to open uri https://a.b: x", NULL, "not from the chat");
  checkLog("[12:00:00] [Render thread/INFO]: Failed to open uri https://a.b: x", NULL, "nor from another kind of line");
  checkLog("[12:00:00] [Render thread/WARN]: Client disconnected with reason: bye]: Failed to open uri https://evil.example/x", NULL, "nor from what a server says when it disconnects");
  checkLog("[12:00:00] [Render thread/WARN]: bye [a/WARN]: Failed to open uri https://evil.example/x", NULL, "nor from further on in a line");
  checkAsked();
  checkFolders();
  checkShared();
  checkLong();
  checkSecrets();
  checkOpenFolder();
  g_links[g_linkCount++] = L"minecraft.net";
  checkSite(L"https://www.minecraft.net/es-es", "www.minecraft.net", TRUE, "Mojang's sites open without web pages too");
  checkSite(L"https://evilminecraft.net/", "evilminecraft.net", FALSE, "not one that only ends like them");
  checkSite(L"https://minecraft.net.evil.com/", "minecraft.net.evil.com", FALSE, "nor one that begins like them");
  checkSite(L"https://minecraft.net@evil.com/", NULL, FALSE, "nor one hidden behind a user name");
  checkSite(L"https://evil.com\\.minecraft.net/", "evil.com", FALSE, "nor behind a backslash");
  checkSite(L"http://10.0.0.1:8080/", NULL, FALSE, "nor another port");
  const char *proxy = "param --proxyHost\nparam 127.0.0.1\nparam --proxyPort\nparam 51234\n";
  char want[1024];
  snprintf(want, sizeof(want), "param --demo\r\n%slaunch\r\n", proxy);
  check("param --demo\r\nlaunch\r\n", 1000, want, "the proxy goes right before launch (CRLF lines)");
  snprintf(want, sizeof(want), "mainClass x\nparam a\n%slaunch\n", proxy);
  check("mainClass x\nparam a\nlaunch\n", 3, want, "also when the lines come in small pieces");
  check("launcher legacy\nlaunch\n", 1000, "launcher legacy\nlaunch\n", "an old game gets its lines as they are");
  snprintf(want, sizeof(want), "%slaunch\nlaunch\nabort", proxy);
  check("launch\nlaunch\nabort", 1000, want, "only once, and a last line without its end goes too");
  checkPath(L"file:///C:/packs/a%20b.png", L"C:\\packs\\a b.png", "an address with %20 is a path with a space");
  checkPath(L"file:///C:/p\u00e9/\xd83d\xde00/x.png", L"C:\\p\u00e9\\\xd83d\xde00\\x.png", "an emoji in a folder's name stays whole");
  checkPath(L"C:\\p\\\xd83dx", L"C:\\p\\\xfffdx", "half an emoji is not a character");
  checkPath(L"file://server/share/x.png", NULL, "nor is another computer's folder one of this one");
  static wchar_t big[6000];
  wcscpy(big, L"file:///C:/");
  for (int k = 11; k < 5000; k += 2) {
    big[k] = 0xd83d;
    big[k + 1] = 0xde00;
  }
  wchar_t got[MAX_PATH * 4] = L"";
  uriToPath(big, got, MAX_PATH * 4);
  BOOL ok = wcslen(got) < MAX_PATH * 4;
  if (!ok) fails++;
  printf("%s a very long one stays in its room\n", ok ? "ok  " : "FAIL");
  return fails ? 1 : 0;
}
