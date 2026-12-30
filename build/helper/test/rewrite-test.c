// Unit test for the title rewriting of havihub-windows.c (runs under Wine or Windows)
#define WinMain hh_real_WinMain
#include "../havihub-windows.c"
#undef WinMain
#include <stdio.h>

static int fails;

static void check(const wchar_t *in, const wchar_t *expect) {
  wchar_t out[768];
  BOOL changed = hh_rewriteTitle(in, L"Havi Hub", out, 768);
  const wchar_t *got = changed ? out : in;
  BOOL ok = expect ? (changed && wcscmp(got, expect) == 0) : !changed;
  if (!ok) fails++;
  wprintf(L"%ls  \"%ls\" -> \"%ls\"\n", ok ? L"ok  " : L"FAIL", in, got);
}

static void put(const wchar_t *p, const char *text) {
  HANDLE h = CreateFileW(p, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
  DWORD n;
  WriteFile(h, text, (DWORD)strlen(text), &n, NULL);
  CloseHandle(h);
}
static BOOL has(const wchar_t *p, const char *text) {
  char got[64] = "";
  HANDLE h = CreateFileW(p, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return FALSE;
  DWORD n = 0;
  ReadFile(h, got, 63, &n, NULL);
  CloseHandle(h);
  return strcmp(got, text) == 0;
}
static DWORD WINAPI letGo(LPVOID h) {
  Sleep(700);
  CloseHandle((HANDLE)h);
  return 0;
}
static void say(BOOL ok, const wchar_t *what) {
  if (!ok) fails++;
  wprintf(L"%ls  %ls\n", ok ? L"ok  " : L"FAIL", what);
}
// the portable .exe replaced once it is free
static void replaces(void) {
  wchar_t dir[MAX_PATH], a[MAX_PATH * 2], b[MAX_PATH * 2];
  GetTempPathW(MAX_PATH, dir);
  swprintf(a, MAX_PATH * 2, L"%lshh new \u00f1 %lu.exe", dir, GetCurrentProcessId());
  swprintf(b, MAX_PATH * 2, L"%lshh old \u00f1 %lu.exe", dir, GetCurrentProcessId());
  put(a, "new");
  put(b, "old");
  HANDLE held = CreateFileW(b, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  say(!hh_replace(a, b, 600) && has(a, "new"), L"open: nothing changes");
  CloseHandle(CreateThread(NULL, 0, letGo, held, 0, NULL));
  say(hh_replace(a, b, 10000) && has(b, "new"), L"closed meanwhile: it takes its place");
  say(GetFileAttributesW(a) == INVALID_FILE_ATTRIBUTES, L"and nothing is left");
  ULONGLONG t = GetTickCount64();
  say(!hh_replace(a, b, 5000) && GetTickCount64() - t < 2000 && has(b, "new"), L"no new file: at once, and the one there was stays");
  DeleteFileW(b);
}

int main(void) {
  replaces();
  check(L"Prism Launcher 11.1.1", L"Havi Hub");
  check(L"Prism Launcher", L"Havi Hub");
  check(L"Consola - Prism Launcher 11.1.1", L"Consola - Havi Hub");
  check(L"Prism Launcher 9.4-rc1 - Agregar cuenta", L"Havi Hub - Agregar cuenta");
  check(L"Prism Launcher 10.0.0+abc", L"Havi Hub");
  check(L"Prism Launcher - Prism Launcher 11.1.1", L"Havi Hub");
  check(L"[26.2] Vanilla - Prism Launcher 11.1.1", L"[26.2] Vanilla - Havi Hub");
  check(L"Prism Launcher Quick Setup - Prism Launcher 11.1.1", L"Havi Hub Quick Setup");
  check(L"Configuración rápida de Prism Launcher - Prism Launcher 11.1.1", L"Configuración rápida de Havi Hub");
  check(L"Agregar cuenta - Prism Launcher 11.1.1", L"Agregar cuenta - Havi Hub");
  // an engine already renamed by Havi Hub: only its version goes
  check(L"Havi Hub 11.1.1", L"Havi Hub");
  check(L"Add Microsoft Account - Havi Hub 11.1.1", L"Add Microsoft Account - Havi Hub");
  check(L"Havi Hub Quick Setup - Havi Hub 11.1.1", L"Havi Hub Quick Setup");
  check(L"Havi Hub - Agregar cuenta", NULL);
  check(L"Minecraft* 1.21.1", NULL);
  check(L"Havi Hub", NULL);
  check(L"", NULL);
  wprintf(L"%d failed\n", fails);
  return fails ? 1 : 0;
}
