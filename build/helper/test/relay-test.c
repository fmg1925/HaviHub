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
  checkPointer();
  checkLog("[12:00:00] [IO-Worker-1/WARN]: Failed to open uri file:///C:/a%20b/resourcepacks/: Couldn't open given URL.", "file:///C:/a%20b/resourcepacks/", "a folder the game could not open is read from its log");
  checkLog("[27Dec2026 12:00:00.123] [IO-Worker-1/WARN] [com.mojang.blaze3d.Blaze3D/]: Failed to open uri https://a.b/c?d=e:f: x", "https://a.b/c?d=e:f", "also as Forge writes it");
  checkLog("[12:00:00] [Render thread/INFO]: [CHAT] <x> [a/WARN]: Failed to open uri https://a.b: x", NULL, "not from the chat");
  checkLog("[12:00:00] [Render thread/INFO]: Failed to open uri https://a.b: x", NULL, "nor from another kind of line");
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
