// Asks for links and folders to be opened the way the game does since 26.3
// (net.minecraft: Blaze3D.openUri): SDL_OpenURL and, when it says no, a
// warning in the game's log. For scripts/sandbox-test.mjs. The arguments: the
// game's log, how long to stay open (seconds), then each address. "read:<file>":
// not to be opened but read, again and again until it can be, or it ends.
// "save:<name>": a "save as" as Flashback asks for it, and a file written there.
// "savemp4:<name>": the same, for a dialog that says the kind.
// "pick:<folder>": an "open" that begins there, and what the file says.
// "churn:<folder>": files and folders made there and given their real name right
// after, as mods save; says how many times it was refused.
// "select:<file>": shown in its folder, with Windows' explorer.
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.lwjgl.sdl.SDLDialog;
import org.lwjgl.sdl.SDL_DialogFileFilter;
import org.lwjgl.sdl.SDLError;
import org.lwjgl.sdl.SDLMisc;
import org.lwjgl.system.MemoryUtil;

public class Opener {
  public static void main(String[] args) throws Exception {
    long end = System.currentTimeMillis() + Long.parseLong(args[1]) * 1000;
    try (Writer log = new OutputStreamWriter(new FileOutputStream(args[0], true), StandardCharsets.UTF_8)) {
      for (int i = 2; i < args.length; i++) {
        if (args[i].startsWith("read:")) continue;
        if (args[i].startsWith("save:") || args[i].startsWith("savemp4:")) {
          String name = args[i].substring(args[i].indexOf(':') + 1);
          SDL_DialogFileFilter.Buffer kinds = null;
          if (args[i].startsWith("savemp4:")) {
            kinds = SDL_DialogFileFilter.calloc(1);
            kinds.get(0).name(MemoryUtil.memUTF8("MP4")).pattern(MemoryUtil.memUTF8("mp4"));
          }
          java.util.concurrent.CompletableFuture<String> said = new java.util.concurrent.CompletableFuture<>();
          SDLDialog.SDL_ShowSaveFileDialog((data, list, filter) -> said.complete(list == 0 ? "error " + SDLError.SDL_GetError() : MemoryUtil.memGetAddress(list) == 0 ? "cancelled" : MemoryUtil.memUTF8(MemoryUtil.memGetAddress(list))), 0L, 0L, kinds, new File(name).getAbsolutePath());
          String to;
          try {
            to = said.get(20, java.util.concurrent.TimeUnit.SECONDS);
            if (new File(to).isAbsolute()) try (FileOutputStream f = new FileOutputStream(to)) {
              f.write("video".getBytes());
            }
          } catch (Exception e) {
            to = "nothing: " + e;
          }
          System.out.println(args[i].substring(0, args[i].indexOf(':')) + "=" + to);
          continue;
        }
        if (args[i].startsWith("pick:")) {
          java.util.concurrent.CompletableFuture<String> said = new java.util.concurrent.CompletableFuture<>();
          SDLDialog.SDL_ShowOpenFileDialog((data, list, filter) -> said.complete(list == 0 ? "error " + SDLError.SDL_GetError() : MemoryUtil.memGetAddress(list) == 0 ? "cancelled" : MemoryUtil.memUTF8(MemoryUtil.memGetAddress(list))), 0L, 0L, null, args[i].substring(5), false);
          String what;
          try {
            String from = said.get(20, java.util.concurrent.TimeUnit.SECONDS);
            what = from;
            if (new File(from).isAbsolute()) {
              what = new String(java.nio.file.Files.readAllBytes(new File(from).toPath()), StandardCharsets.UTF_8);
              try (FileOutputStream f = new FileOutputStream(from, true)) {
                f.write('!');
                what += " (and it could write in it)";
              } catch (IOException e) {
              }
            }
          } catch (Exception e) {
            what = "nothing: " + e;
          }
          System.out.println("pick" + i + "=" + what);
          continue;
        }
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
        if (args[i].startsWith("churn:")) {
          java.nio.file.Path at = new File(args[i].substring(6)).toPath();
          int bad = 0;
          String why = "";
          for (int n = 0; n < 300; n++) {
            try {
              java.nio.file.Path tmp = at.resolve(n + ".tmp");
              java.nio.file.Files.createDirectories(tmp);
              java.nio.file.Files.write(tmp.resolve("a"), new byte[] {1});
              java.nio.file.Files.write(tmp.resolve("b"), new byte[] {2});
              java.nio.file.Files.move(tmp, at.resolve("done " + n));
              java.nio.file.Files.write(at.resolve("config.tmp"), new byte[] {3});
              java.nio.file.Files.move(at.resolve("config.tmp"), at.resolve("config.json"), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException e) {
              bad++;
              why = e.toString();
            }
          }
          System.out.println("churn=" + (bad == 0 ? "ok" : bad + " of 300: " + why));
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
