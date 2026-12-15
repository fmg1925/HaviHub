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
    // the rest of the engine's lines (a sandbox without web pages adds its proxy before "launch")
    StringBuilder all = new StringBuilder(line == null ? "" : line);
    for (int i = 0; i < 50 && line != null && !line.equals("launch"); i++) {
      line = in.readLine();
      if (line != null) all.append('|').append(line);
    }
    System.out.println("stdin-all=" + all);
    // what the kernel says of this process: its system call filter (2: a
    // filter), no_new_privs, its capabilities, and its cgroup
    try (BufferedReader st = new BufferedReader(new FileReader("/proc/self/status"))) {
      for (String l; (l = st.readLine()) != null; ) {
        if (l.startsWith("Seccomp:")) System.out.println("status-seccomp=" + l.substring(8).trim());
        if (l.startsWith("NoNewPrivs:")) System.out.println("status-nnp=" + l.substring(11).trim());
        if (l.startsWith("CapEff:")) System.out.println("status-capeff=" + l.substring(7).trim());
      }
    } catch (Exception e) {
      System.out.println("status-seccomp=" + e.getClass().getSimpleName());
    }
    try (BufferedReader cg = new BufferedReader(new FileReader("/proc/self/cgroup"))) {
      System.out.println("cgroup=" + cg.readLine());
    } catch (Exception e) {
      System.out.println("cgroup=" + e.getClass().getSimpleName());
    }
    // a key of the person's for another service, in the environment
    String token = System.getenv("GITHUB_TOKEN");
    System.out.println("env-token=" + (token == null ? "none" : token));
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
    for (String[] k : new String[][] {{"port", "loopback"}, {"webPort", "web"}}) {
      Matcher p = Pattern.compile("\"" + k[0] + "\":(\\d+)").matcher(json);
      if (!p.find()) continue;
      try (Socket s = new Socket()) {
        s.connect(new InetSocketAddress("127.0.0.1", Integer.parseInt(p.group(1))), 3000);
        System.out.println(k[1] + "=connected");
      } catch (Exception e) {
        System.out.println(k[1] + "=" + e.getClass().getSimpleName());
      }
    }
    // places outside this computer ("remote": ["host:port", ...]): a web page's port, or a server's
    Matcher rm = Pattern.compile("\"remote\":\\[([^\\]]*)\\]").matcher(json);
    if (rm.find()) {
      Matcher one = Pattern.compile("\"([^\":]+):(\\d+)\"").matcher(rm.group(1));
      while (one.find()) {
        try (Socket s = new Socket()) {
          s.connect(new InetSocketAddress(one.group(1), Integer.parseInt(one.group(2))), 5000);
          System.out.println("remote-" + one.group(1) + "-" + one.group(2) + "=connected");
        } catch (Exception e) {
          System.out.println("remote-" + one.group(1) + "-" + one.group(2) + "=" + e.getClass().getSimpleName());
        }
      }
    }
    // Minecraft's way to Mojang through the proxy it is given ("viaProxy": "host"): SOCKS, then TLS
    Matcher vp = Pattern.compile("\"viaProxy\":\"([^\"]+)\",\"proxyPort\":(\\d+)").matcher(json);
    if (vp.find()) {
      try (Socket raw = new Socket(new Proxy(Proxy.Type.SOCKS, new InetSocketAddress("127.0.0.1", Integer.parseInt(vp.group(2)))))) {
        raw.connect(InetSocketAddress.createUnresolved(vp.group(1), 443), 10000);
        raw.setSoTimeout(15000);
        javax.net.ssl.SSLSocket tls = (javax.net.ssl.SSLSocket) ((javax.net.ssl.SSLSocketFactory) javax.net.ssl.SSLSocketFactory.getDefault()).createSocket(raw, vp.group(1), 443, true);
        tls.startHandshake();
        System.out.println("proxied=ok");
      } catch (Exception e) {
        System.out.println("proxied=" + e.getClass().getSimpleName());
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
