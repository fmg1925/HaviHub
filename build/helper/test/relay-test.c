// Unit test for the launch lines relay of havihub-sandbox.c (a game without
// web pages gets Havi Hub's proxy), for the paths a game asks to open and for
// the links it may open with each network: runs under Wine or Windows
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <shellapi.h>
// what would open in the person's browser, only noted
static wchar_t g_opened[4096];
static HINSTANCE noteOpen(HWND w, LPCWSTR verb, LPCWSTR what, LPCWSTR args, LPCWSTR dir, INT show) {
  (void)w, (void)verb, (void)args, (void)dir, (void)show;
  wcsncpy(g_opened, what, 4095);
  return (HINSTANCE)42;
}
#undef ShellExecuteW
#define ShellExecuteW noteOpen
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

// ---- links: the helper's policy, as Havi Hub writes it, in a temporary folder
static wchar_t g_dir[MAX_PATH];
static void put(const wchar_t *name, const char *text) {
  wchar_t p[MAX_PATH * 2];
  swprintf(p, MAX_PATH * 2, L"%ls\\%ls", g_dir, name);
  HANDLE h = CreateFileW(p, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
  DWORD n;
  WriteFile(h, text, (DWORD)strlen(text), &n, NULL);
  CloseHandle(h);
}
static void network(int net) {
  char dir[MAX_PATH * 3], text[2048];
  WideCharToMultiByte(CP_UTF8, 0, g_dir, -1, dir, sizeof(dir), NULL, NULL);
  snprintf(text, sizeof(text), "net\t%d\r\nweb\tminecraft.net\r\nweb\tmojang.com\r\nask\t%s\r\n", net, dir);
  put(L"policy.txt", text);
  wchar_t p[MAX_PATH * 2];
  swprintf(p, MAX_PATH * 2, L"%ls\\policy.txt", g_dir);
  if (!readPolicy(p)) fails++, printf("FAIL the policy is read\n");
}

// the person: answers the next question, and keeps what it was
static char g_asked[1024];
static DWORD WINAPI person(LPVOID answer) {
  wchar_t pat[MAX_PATH * 2];
  swprintf(pat, MAX_PATH * 2, L"%ls\\ask\\*.req", g_dir);
  for (int i = 0; i < 100; i++, Sleep(50)) {
    WIN32_FIND_DATAW fd;
    HANDLE f = FindFirstFileW(pat, &fd);
    if (f == INVALID_HANDLE_VALUE) continue;
    FindClose(f);
    wchar_t rel[MAX_PATH], req[MAX_PATH * 2];
    swprintf(req, MAX_PATH * 2, L"%ls\\ask\\%ls", g_dir, fd.cFileName);
    HANDLE h = CreateFileW(req, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    DWORD n = 0;
    if (h != INVALID_HANDLE_VALUE) {
      ReadFile(h, g_asked, sizeof(g_asked) - 1, &n, NULL);
      CloseHandle(h);
    }
    g_asked[n] = 0;
    if (wcslen(fd.cFileName) != 20) return 1;  // 16 hex digits and .req: what Havi Hub reads
    swprintf(rel, MAX_PATH, L"ask\\%.16ls.ans", fd.cFileName);
    put(rel, (const char *)answer);
    return 0;
  }
  return 1;
}

// answer: the person's, or NULL when nothing is to be asked
static void checkLink(const wchar_t *url, const char *answer, BOOL opens, const char *what) {
  g_openTokens = 5;
  g_opened[0] = 0;
  g_asked[0] = 0;
  HANDLE t = answer ? CreateThread(NULL, 0, person, (LPVOID)answer, 0, NULL) : NULL;
  ULONGLONG from = GetTickCount64();
  openForGame(url);
  BOOL ok = opens ? !wcscmp(g_opened, url) : !g_opened[0];
  if (t) {
    WaitForSingleObject(t, 10000);
    CloseHandle(t);
    if (!g_asked[0]) ok = FALSE;
  } else if (GetTickCount64() - from > 5000) ok = FALSE;  // (it asked, and waited)
  if (!ok) fails++;
  printf("%s %s\n", ok ? "ok  " : "FAIL", what);
}

static void links(void) {
  wchar_t tmp[MAX_PATH], sub[MAX_PATH * 2];
  GetTempPathW(MAX_PATH, tmp);
  swprintf(g_dir, MAX_PATH, L"%lshh-links-%lu", tmp, GetCurrentProcessId());
  CreateDirectoryW(g_dir, NULL);
  swprintf(sub, MAX_PATH * 2, L"%ls\\ask", g_dir);
  CreateDirectoryW(sub, NULL);
  swprintf(sub, MAX_PATH * 2, L"%ls\\allow", g_dir);
  CreateDirectoryW(sub, NULL);
  put(L"allow\\Mi \u00d1and\u00fa.txt", "other.example\nallowed.example\n");
  SetEnvironmentVariableW(L"INST_ID", L"Mi \u00d1and\u00fa");
  const wchar_t *site = L"https://site.example/?q=1";
  network(1);
  checkLink(site, NULL, TRUE, "with the whole network, a link opens");
  network(0);
  checkLink(site, NULL, FALSE, "without network, none does");
  checkLink(L"https://www.minecraft.net/a", NULL, FALSE, "not even Minecraft's");
  network(2);
  checkLink(L"https://www.minecraft.net/a", NULL, TRUE, "without web pages, Minecraft's does");
  checkLink(L"HTTPS://Minecraft.NET?x", NULL, TRUE, "however it is written");
  checkLink(L"http://allowed.example:80/a", NULL, TRUE, "and a site allowed for the profile");
  checkLink(L"https://minecraft.net@site.example/", NULL, FALSE, "not one that only looks like it (a user name)");
  checkLink(L"https://site.example\\.minecraft.net/", NULL, FALSE, "nor with a backslash");
  checkLink(L"https://localhost/", NULL, FALSE, "nor this computer");
  checkLink(L"https://site.example:8443/", NULL, FALSE, "nor another port");
  checkLink(L"https://xminecraft.net/", "deny", FALSE, "another site is asked about, and denied it doesn't open");
  checkLink(L"https://xminecraft.net/b", NULL, FALSE, "nor is it asked about again");
  checkLink(site, "once", TRUE, "allowed once, it opens");
  BOOL ok = strstr(g_asked, "\"profile\":\"Mi \xc3\x91" "and\xc3\xba\"") && strstr(g_asked, "\"host\":\"site.example\"") && strstr(g_asked, "\"port\":443");
  if (!ok) fails++;
  printf("%s the question says the profile and the site: %s\n", ok ? "ok  " : "FAIL", g_asked);
  swprintf(sub, MAX_PATH * 2, L"%ls\\ask\\*.*", g_dir);
  WIN32_FIND_DATAW fd;
  int left = 0;
  HANDLE f = FindFirstFileW(sub, &fd);
  if (f != INVALID_HANDLE_VALUE) {
    do left += fd.cFileName[0] != L'.';
    while (FindNextFileW(f, &fd));
    FindClose(f);
  }
  if (left) fails++;
  printf("%s and nothing of it is left\n", left ? "FAIL" : "ok  ");
  const wchar_t *all[] = {L"policy.txt", L"allow\\Mi \u00d1and\u00fa.txt"};
  for (int i = 0; i < 2; i++) {
    swprintf(sub, MAX_PATH * 2, L"%ls\\%ls", g_dir, all[i]);
    DeleteFileW(sub);
  }
  swprintf(sub, MAX_PATH * 2, L"%ls\\ask", g_dir);
  RemoveDirectoryW(sub);
  swprintf(sub, MAX_PATH * 2, L"%ls\\allow", g_dir);
  RemoveDirectoryW(sub);
  RemoveDirectoryW(g_dir);
}

int main(void) {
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
  links();
  return fails ? 1 : 0;
}
