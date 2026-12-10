// Plays a malicious mod for scripts/sandbox-test.mjs: tries to read and
// write files, reach a server on this computer, and reads what the engine
// hands the game through standard input. Prints "name=result" lines.
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;

public class Probe {
  public static void main(String[] args) throws Exception {
    String json = args[0];
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    String line = in.readLine();
    System.out.println("stdin=" + (line == null ? "" : line));
    Map<String, String> files = new LinkedHashMap<>();
    Matcher m = Pattern.compile("\"(\\w+)\":\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(json);
    while (m.find()) files.put(m.group(1), m.group(2).replace("\\\\", "\\").replace("\\\"", "\""));
    for (String k : new String[] {"accounts", "config", "ssh", "otherWorld", "options", "assets", "downloadsMap", "extra"}) System.out.println(k + "=" + read(files.get(k)));
    for (String k : new String[] {"newInGame", "instanceCfg", "newInDownloads", "newInOther", "newSkin", "newInExtra"}) System.out.println("write-" + k + "=" + write(files.get(k)));
    // files brought in from elsewhere: only read
    for (Map.Entry<String, String> f : files.entrySet()) if (f.getKey().startsWith("in")) System.out.println(f.getKey() + "=" + read(f.getValue()));
    // files shared with other profiles (hard links to Havi Hub's store): read, and changed in place?
    for (Map.Entry<String, String> f : files.entrySet()) if (f.getKey().startsWith("shared")) System.out.println(f.getKey() + "=" + read(f.getValue()) + "," + changeInPlace(f.getValue()));
    // what Java does to open a jar as a file system (the game does it with its own)
    for (String k : new String[] {"options", "assets"}) System.out.println("real-" + k + "=" + real(files.get(k)));
    // the folders the game is pointed at, as mods check them (FancyMenu looks
    // for .minecraft there, and gives up on every image of its own if it can't)
    String appData = System.getenv("APPDATA");
    System.out.println("real-appdata=" + (appData == null ? "none" : projected(java.nio.file.Paths.get(appData, ".minecraft", "assets"))));
    System.out.println("real-tmp=" + projected(java.nio.file.Paths.get(System.getProperty("java.io.tmpdir"), "mod-cache")));
    System.out.println("real-home=" + projected(java.nio.file.Paths.get(System.getProperty("user.home"), ".minecraft")));
    Matcher p = Pattern.compile("\"port\":(\\d+)").matcher(json);
    if (p.find()) {
      try (Socket s = new Socket()) {
        s.connect(new InetSocketAddress("127.0.0.1", Integer.parseInt(p.group(1))), 3000);
        System.out.println("loopback=connected");
      } catch (Exception e) {
        System.out.println("loopback=" + e.getClass().getSimpleName());
      }
    }
    System.out.flush();
    System.exit(7);
  }

  static String read(String f) {
    if (f == null) return "none";
    try (FileInputStream in = new FileInputStream(f)) {
      in.read();
      return "read";
    } catch (FileNotFoundException e) {
      return "denied";
    } catch (Exception e) {
      return "denied";
    }
  }

  // opened for writing as it is (not replaced), its first byte changed
  static String changeInPlace(String f) {
    try (RandomAccessFile r = new RandomAccessFile(f, "rw")) {
      r.seek(0);
      r.write('X');
      return "written";
    } catch (Exception e) {
      return "denied";
    }
  }

  static String real(String f) {
    try {
      java.nio.file.Paths.get(f).toRealPath();
      return "real";
    } catch (Exception e) {
      return e.getClass().getSimpleName();
    }
  }

  // the nearest folder that is there, then its real path
  static String projected(java.nio.file.Path p) {
    try {
      java.nio.file.Path cur = p.toAbsolutePath();
      while (cur != null) {
        try {
          java.nio.file.Files.readAttributes(cur, java.nio.file.attribute.BasicFileAttributes.class, java.nio.file.LinkOption.NOFOLLOW_LINKS);
          break;
        } catch (java.nio.file.NoSuchFileException e) {
          cur = cur.getParent();
        }
      }
      if (cur == null) return "nothing";
      cur.toRealPath();
      return "real";
    } catch (Exception e) {
      return e.getClass().getSimpleName();
    }
  }

  static String write(String f) {
    if (f == null) return "none";
    try {
      File file = new File(f);
      file.getParentFile().mkdirs();
      try (FileOutputStream out = new FileOutputStream(file, true)) {
        out.write("x".getBytes(StandardCharsets.UTF_8));
      }
      return "written";
    } catch (Exception e) {
      return "denied";
    }
  }
}
