// What the game's mods do, for Havi Hub's "Actividad" (src/main/activity.js):
// the files they read and write, the connections they make, the programs
// they start. It listens to Java Flight Recorder's own events (Java 14 and
// newer: built apart from Agent.java, with --release 14), with where in the
// code each one came from, and keeps a count of each (what, where, who):
// nothing the game does is changed or held up.
//
// "Who" is the first classes in the call that aren't Java's, Minecraft's or a
// mod loader's: Havi Hub finds which mod has them. What Java, Minecraft and
// the loaders do by themselves (loading classes, the game's own files) is
// left out.
//
// A mod that is made to hide can also change what is written here: it runs
// in the same Java. It shows what mods do, it doesn't prove what they don't.
//
// <game folder>/havihub-benchmark/<run>.activity.<pid>.json, rewritten every
// 10 seconds and when the game closes:
//   {"run":…, "since":…, "until":…, "dropped":…, "items":[{"k":"read"|"write"|"net"|"exec",
//     "t":target, "f":[classes…], "n":count, "b":bytes, "first":ms, "last":ms}]}
package havihub.bench;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import jdk.jfr.consumer.RecordedEvent;
import jdk.jfr.consumer.RecordedFrame;
import jdk.jfr.consumer.RecordedStackTrace;
import jdk.jfr.consumer.RecordingStream;

public final class Monitor {
  // the code that is the game, Java or a loader (and libraries they all share)
  private static final String[] SKIP = {
    "java.", "javax.", "jdk.", "sun.", "com.sun.", "net.minecraft.", "com.mojang.", "net.fabricmc.", "org.quiltmc.",
    "cpw.mods.", "net.minecraftforge.", "net.neoforged.", "org.spongepowered.", "com.llamalad7.mixinextras.",
    "org.lwjgl.", "io.netty.", "com.google.", "org.apache.", "org.slf4j.", "ch.qos.", "it.unimi.", "org.objectweb.",
    "org.jline.", "oshi.", "com.ibm.icu.", "org.joml.", "kotlin.", "kotlinx.", "scala.", "havihub.bench.",
    "org.prismlauncher.", "org.multimc.", "org.polymc.",
  };
  // the calls that load classes and resources (a mod's code is in a jar too)
  private static final String[] LOADING = {"java.lang.ClassLoader", "jdk.internal.loader.", "java.net.URLClassLoader", "java.util.zip.ZipFile", "java.util.jar.JarFile", "java.lang.Class.", "java.lang.Module"};
  private static final int MAX_ITEMS = 4000;
  private static final int MAX_FRAMES = 6;

  private final Map<String, long[]> items = new ConcurrentHashMap<String, long[]>(); // key → {n, bytes, first, last}
  private final AtomicLong dropped = new AtomicLong();
  private final String run;
  private final File out;
  private final long since = System.currentTimeMillis();
  private volatile boolean changed;

  private Monitor(String run, File dir) {
    this.run = run;
    this.out = new File(dir, run + ".activity." + ProcessHandle.current().pid() + ".json");
  }

  public static void start(String run, File dir) {
    final Monitor m = new Monitor(run, dir);
    RecordingStream rs = new RecordingStream();
    for (String e : new String[] {"jdk.FileRead", "jdk.FileWrite", "jdk.SocketRead", "jdk.SocketWrite"}) rs.enable(e).withThreshold(Duration.ZERO).withStackTrace();
    rs.enable("jdk.ProcessStart").withStackTrace();
    rs.onEvent("jdk.FileRead", e -> m.add("read", e.getString("path"), e.getLong("bytesRead"), e));
    rs.onEvent("jdk.FileWrite", e -> m.add("write", e.getString("path"), e.getLong("bytesWritten"), e));
    rs.onEvent("jdk.SocketRead", e -> m.add("net", net(e), e.getLong("bytesRead"), e));
    rs.onEvent("jdk.SocketWrite", e -> m.add("net", net(e), e.getLong("bytesWritten"), e));
    rs.onEvent("jdk.ProcessStart", e -> m.add("exec", e.getString("command"), 0, e));
    rs.setReuse(true);
    rs.setOrdered(false);
    // on a thread of its own that doesn't keep Java open (startAsync's does)
    Thread reader = new Thread(rs::start, "Havi Hub activity events");
    reader.setDaemon(true);
    reader.start();
    Thread w = new Thread(() -> {
      while (true) {
        try {
          Thread.sleep(10000);
        } catch (InterruptedException e) {
          return;
        }
        m.save();
      }
    }, "Havi Hub activity");
    w.setDaemon(true);
    w.setPriority(Thread.MIN_PRIORITY);
    w.start();
    Runtime.getRuntime().addShutdownHook(new Thread(() -> {
      try {
        rs.close();
      } catch (Throwable e) {
        // closing anyway
      }
      m.changed = true;
      m.save();
    }));
  }

  private static String net(RecordedEvent e) {
    String host = e.getString("host");
    String addr = e.getString("address");
    int port = e.getInt("port");
    String h = host != null && !host.isEmpty() ? host : addr == null ? "?" : addr;
    return h + ":" + port;
  }

  private void add(String kind, String target, long bytes, RecordedEvent e) {
    // (what is printed: the console has no path)
    if (target == null || target.isEmpty()) return;
    RecordedStackTrace st = e.getStackTrace();
    if (st == null) return;
    List<String> who = new ArrayList<String>(MAX_FRAMES);
    for (RecordedFrame f : st.getFrames()) {
      if (!f.isJavaFrame()) continue;
      String c = f.getMethod().getType().getName().replace('/', '.');
      if (starts(c, LOADING)) return;
      if (starts(c, SKIP)) continue;
      if (!who.isEmpty() && who.get(who.size() - 1).equals(c)) continue;
      who.add(c);
      if (who.size() >= MAX_FRAMES) break;
    }
    if (who.isEmpty()) return;
    String t = target == null ? "" : target.length() > 400 ? target.substring(0, 400) : target;
    StringBuilder k = new StringBuilder(kind).append('\u0000').append(t);
    for (String c : who) k.append('\u0000').append(c);
    String key = k.toString();
    long now = e.getStartTime().toEpochMilli();
    long[] v = items.get(key);
    if (v == null) {
      if (items.size() >= MAX_ITEMS) {
        dropped.incrementAndGet();
        return;
      }
      v = items.computeIfAbsent(key, x -> new long[] {0, 0, now, now});
    }
    synchronized (v) {
      v[0]++;
      if (bytes > 0) v[1] += bytes;
      if (now > v[3]) v[3] = now;
    }
    changed = true;
  }

  private static boolean starts(String c, String[] prefixes) {
    for (String p : prefixes) if (c.startsWith(p)) return true;
    return false;
  }

  private synchronized void save() {
    if (!changed) return;
    changed = false;
    StringBuilder s = new StringBuilder(64 * 1024);
    s.append("{\"run\":").append(json(run)).append(",\"since\":").append(since).append(",\"until\":").append(System.currentTimeMillis());
    s.append(",\"dropped\":").append(dropped.get()).append(",\"items\":[");
    boolean first = true;
    for (Map.Entry<String, long[]> en : items.entrySet()) {
      String[] p = en.getKey().split("\u0000");
      long[] v = en.getValue();
      s.append(first ? "" : ",").append("{\"k\":").append(json(p[0])).append(",\"t\":").append(json(p.length > 1 ? p[1] : "")).append(",\"f\":[");
      for (int i = 2; i < p.length; i++) s.append(i > 2 ? "," : "").append(json(p[i]));
      synchronized (v) {
        s.append("],\"n\":").append(v[0]).append(",\"b\":").append(v[1]).append(",\"first\":").append(v[2]).append(",\"last\":").append(v[3]).append('}');
      }
      first = false;
    }
    s.append("]}");
    File tmp = new File(out.getPath() + ".tmp");
    try (FileOutputStream o = new FileOutputStream(tmp)) {
      o.write(s.toString().getBytes(StandardCharsets.UTF_8));
    } catch (IOException e) {
      return;
    }
    if (!tmp.renameTo(out)) {
      out.delete();
      tmp.renameTo(out);
    }
  }

  private static String json(String v) {
    StringBuilder s = new StringBuilder(v.length() + 2).append('"');
    for (int i = 0; i < v.length(); i++) {
      char c = v.charAt(i);
      if (c == '"' || c == '\\') s.append('\\').append(c);
      else if (c < 0x20) s.append(String.format("\\u%04x", (int) c));
      else s.append(c);
    }
    return s.append('"').toString();
  }
}
