// Asks for links and folders to be opened the way the game does since 26.3
// (net.minecraft: Blaze3D.openUri): SDL_OpenURL and, when it says no, a
// warning in the game's log. For scripts/sandbox-test.mjs. The arguments: the
// game's log, how long to stay open (seconds), then each address. "read:<file>":
// not to be opened but read, again and again until it can be, or it ends.
// "select:<file>": shown in its folder, with Windows' explorer.
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.lwjgl.sdl.SDLError;
import org.lwjgl.sdl.SDLMisc;

public class Opener {
  public static void main(String[] args) throws Exception {
    long end = System.currentTimeMillis() + Long.parseLong(args[1]) * 1000;
    try (Writer log = new OutputStreamWriter(new FileOutputStream(args[0], true), StandardCharsets.UTF_8)) {
      for (int i = 2; i < args.length; i++) {
        if (args[i].startsWith("read:")) continue;
        if (args[i].startsWith("select:")) {
          // as a mod's "show in folder" does on Windows
          try {
            new ProcessBuilder("explorer.exe", "/select,", args[i].substring(7)).start();
            System.out.println("select=started");
          } catch (IOException e) {
            System.out.println("select=" + e.getMessage());
          }
          continue;
        }
        boolean ok = SDLMisc.SDL_OpenURL(args[i]);
        System.out.println("open" + (i - 2) + "=" + ok);
        if (!ok) log.write("[12:00:00] [IO-Worker-1/WARN]: Failed to open uri " + args[i] + ": " + SDLError.SDL_GetError() + System.lineSeparator());
        log.flush();
      }
      System.out.println("ready=1");
      System.out.flush();
      for (int i = 2; i < args.length; i++) {
        if (!args[i].startsWith("read:")) continue;
        String r = "missing";
        while (!r.equals("read") && System.currentTimeMillis() < end) {
          File f = new File(args[i].substring(5));
          try (FileInputStream in = new FileInputStream(f)) {
            in.read();
            r = "read";
          } catch (IOException e) {
            r = f.exists() ? "denied" : "missing";
            Thread.sleep(100);
          }
        }
        System.out.println("read" + (i - 2) + "=" + r);
      }
    }
    Thread.sleep(Math.max(0, end - System.currentTimeMillis()));
    System.exit(7);
  }
}
