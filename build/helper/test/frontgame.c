// For scripts/front-test.mjs, on Windows: a game in full screen that asks to
// open its folder as Minecraft does, and who looks at what is in front.
//   frontgame.exe --game <seconds> <address>...   (in the sandbox)
//   frontgame.exe --watch <seconds>               (outside: moves the mouse, as
//                                                  whoever plays, and says each
//                                                  window that comes to the front
//                                                  and its title when it changes;
//                                                  half way, goes back to the game)
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <wchar.h>

static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  return DefWindowProcW(h, m, w, l);
}

static void ask(const wchar_t *uri) {
  wchar_t cmd[4096];
  _snwprintf(cmd, 4095, L"rundll32 url.dll,FileProtocolHandler %ls", uri);
  cmd[4095] = 0;
  STARTUPINFOW si;
  PROCESS_INFORMATION pi;
  ZeroMemory(&si, sizeof(si));
  si.cb = sizeof(si);
  if (!CreateProcessW(NULL, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) return;
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
}

static int game(int seconds, int count, wchar_t **uris) {
  WNDCLASSW c;
  ZeroMemory(&c, sizeof(c));
  c.lpfnWndProc = proc;
  c.hInstance = GetModuleHandleW(NULL);
  c.lpszClassName = L"FrontGame";
  c.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
  RegisterClassW(&c);
  HWND h = CreateWindowExW(0, L"FrontGame", L"Front Game", WS_POPUP | WS_VISIBLE, 0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN), NULL, NULL, c.hInstance, NULL);
  if (!h) return 3;
  ShowWindow(h, SW_SHOW);
  SetForegroundWindow(h);
  ULONGLONG t0 = GetTickCount64();
  int next = 0;
  for (;;) {
    MSG m;
    while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    ULONGLONG t = GetTickCount64() - t0;
    if (next < count && t > (ULONGLONG)(4000 + next * 9000)) ask(uris[next++]);
    if (t > (ULONGLONG)seconds * 1000) return 0;
    Sleep(10);
  }
}

static int watch(int seconds) {
  setvbuf(stdout, NULL, _IONBF, 0);
  HWND last = NULL;
  wchar_t lastTitle[256] = L"";
  BOOL back = FALSE;
  ULONGLONG t0 = GetTickCount64();
  for (int i = 0; GetTickCount64() - t0 < (ULONGLONG)seconds * 1000; i++) {
    INPUT in;
    ZeroMemory(&in, sizeof(in));
    in.type = INPUT_MOUSE;
    in.mi.dwFlags = MOUSEEVENTF_MOVE;
    in.mi.dx = i % 2 ? 3 : -3;
    SendInput(1, &in, sizeof(in));
    // the person goes back to the game, before it asks for the second folder
    if (!back && GetTickCount64() - t0 > 10000) {
      back = TRUE;
      HWND g = FindWindowW(L"FrontGame", NULL);
      if (g) SetForegroundWindow(g);
    }
    HWND fg = GetForegroundWindow();
    // (Explorer's window is called "File Explorer" until it has read the folder)
    wchar_t title[256] = L"";
    if (fg) GetWindowTextW(fg, title, 256);
    if (fg && (fg != last || wcscmp(title, lastTitle))) {
      wchar_t cls[128] = L"";
      char u[1200];
      wcscpy(lastTitle, title);
      GetClassNameW(fg, cls, 128);
      wchar_t line[400];
      _snwprintf(line, 399, L"%llu\t%ls\t%ls\n", GetTickCount64() - t0, cls, title);
      line[399] = 0;
      if (WideCharToMultiByte(CP_UTF8, 0, line, -1, u, sizeof(u), NULL, NULL)) fputs(u, stdout);
      last = fg;
    }
    Sleep(20);
  }
  return 0;
}

int main(void) {
  int argc = 0;
  wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (argc > 2 && !wcscmp(argv[1], L"--watch")) return watch(_wtoi(argv[2]));
  if (argc > 3 && !wcscmp(argv[1], L"--game")) return game(_wtoi(argv[2]), argc - 3, argv + 3);
  return 2;
}
