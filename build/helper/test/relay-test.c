// Unit test for the launch lines relay of havihub-sandbox.c (a game without
// web pages gets Havi Hub's proxy): runs under Wine or Windows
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
  return fails ? 1 : 0;
}
