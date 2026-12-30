// Unit test for the launch lines relay of havihub-sandbox.c (a game without
// web pages gets Havi Hub's proxy) and for the paths a game asks to open:
// runs under Wine or Windows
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

static void checkEnvironment(void) {
  SetEnvironmentVariableW(L"SystemRoot", L"C:\\evil");
  SetEnvironmentVariableW(L"DOTNET_STARTUP_HOOKS", L"C:\\evil\\x.dll");
  ownEnvironment();
  wchar_t v[MAX_PATH] = L"", sys[MAX_PATH];
  GetEnvironmentVariableW(L"SystemRoot", v, MAX_PATH);
  GetSystemWindowsDirectoryW(sys, MAX_PATH);
  expect(!_wcsicmp(v, sys) && !GetEnvironmentVariableW(L"DOTNET_STARTUP_HOOKS", v, MAX_PATH), "what is opened for a game goes by the person's own variables");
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

int main(void) {
  checkEnvironment();
  checkPointer();
  checkLog("[12:00:00] [IO-Worker-1/WARN]: Failed to open uri file:///C:/a%20b/resourcepacks/: Couldn't open given URL.", "file:///C:/a%20b/resourcepacks/", "a folder the game could not open is read from its log");
  checkLog("[27Dec2026 12:00:00.123] [IO-Worker-1/WARN] [com.mojang.blaze3d.Blaze3D/]: Failed to open uri https://a.b/c?d=e:f: x", "https://a.b/c?d=e:f", "also as Forge writes it");
  checkLog("[12:00:00] [Render thread/INFO]: [CHAT] <x> [a/WARN]: Failed to open uri https://a.b: x", NULL, "not from the chat");
  checkLog("[12:00:00] [Render thread/INFO]: Failed to open uri https://a.b: x", NULL, "nor from another kind of line");
  checkLog("[12:00:00] [Render thread/WARN]: Client disconnected with reason: bye]: Failed to open uri https://evil.example/x", NULL, "nor from what a server says when it disconnects");
  checkLog("[12:00:00] [Render thread/WARN]: bye [a/WARN]: Failed to open uri https://evil.example/x", NULL, "nor from further on in a line");
  checkAsked();
  checkFolders();
  checkShared();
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
