// Havi Hub's benchmark agent: measures a Minecraft game from inside its own
// Java, for Havi Hub's "Rendimiento" tab (src/main/bench.js). Loaded only for a
// benchmark run, through JDK_JAVA_OPTIONS (Java 9 and newer):
//   -javaagent:<this jar>=<run id>
// It changes nothing in the game: once a second it reads
//   - the frames per second Minecraft counts itself (the "123 fps …" text it
//     keeps for the F3 screen: a field of the Minecraft object; from 26.1,
//     its static int "fps");
//   - in singleplayer, the integrated server's last 100 tick times (MSPT);
//   - Java's memory, garbage collection, CPU and threads.
// The game's classes have other names in each version and loader (Mojang's,
// Fabric's intermediary, obfuscated), so they are found by what they hold.
//
// It talks with Havi Hub through files in <game folder>/havihub-benchmark:
//   <run>.control  written by Havi Hub: "auto <warm-up s> <length s>" (starts
//                  in a singleplayer world) or "manual <warm-up s> <length s>",
//                  with "start" or "stop" added later
//   <run>.status.json  what it is doing, rewritten every second
//   <run>.jsonl    a header line, then one line per second measured
// Java 8 and newer; nothing but the JDK.
package havihub.bench;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.instrument.Instrumentation;
import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class Agent implements Runnable {
  // the Minecraft class: Mojang's (Forge, NeoForge, 26.x), Fabric's and Quilt's intermediary, Yarn
  private static final String[] NAMES = {"net.minecraft.client.Minecraft", "net.minecraft.class_310", "net.minecraft.client.MinecraftClient"};
  private static final Pattern FPS = Pattern.compile("^(\\d+) fps");

  private final Instrumentation inst;
  private final String run;
  private final long started = System.nanoTime();

  private File dir;
  private Object mc;
  private Field fpsField;
  // or, from 26.1 (no "123 fps" text any more), the count itself: Minecraft's
  // static int "fps" (its names stay Mojang's from 26.1, with any loader)
  private Field fpsCount;
  private Field serverField;
  private Field ticksField;
  private final Map<Class<?>, Field> serverTicks = new HashMap<Class<?>, Field>();
  private long lastFind;

  private String phase = "waiting-game";
  private long phaseSince;
  private int measured;
  private boolean headerWritten;
  private OutputStream out;
  private long gcCount = -1;
  private long gcTime = -1;
  private String glDriver = "";

  private Agent(Instrumentation inst, String run) {
    this.inst = inst;
    this.run = run;
  }

  public static void premain(String args, Instrumentation inst) {
    String run = args == null ? "" : args.replaceAll("[^A-Za-z0-9_-]", "");
    if (run.isEmpty()) return;
    // what each mod does (Havi Hub's "Actividad"): only in the game Havi Hub
    // asked it for, and only where Java has JFR streaming (14 and newer; the
    // class is built for it, so an older Java can't even load it)
    File monitor = new File(new File(System.getProperty("user.dir"), "havihub-benchmark"), run + ".monitor");
    if (monitor.isFile()) {
      try {
        Class.forName("havihub.bench.Monitor").getMethod("start", String.class, File.class).invoke(null, run, monitor.getParentFile());
      } catch (Throwable e) {
        // an older Java: nothing recorded
      }
    }
    Thread t = new Thread(new Agent(inst, run), "Havi Hub benchmark");
    t.setDaemon(true);
    t.setPriority(Thread.MIN_PRIORITY);
    t.start();
  }

  public void run() {
    long next = System.nanoTime();
    while (true) {
      next += 1000000000L;
      long wait = (next - System.nanoTime()) / 1000000L;
      if (wait > 0) {
        try {
          Thread.sleep(wait);
        } catch (InterruptedException e) {
          return;
        }
      } else next = System.nanoTime();
      try {
        if (!tick()) return;
      } catch (Throwable e) {
        // never the game's problem: write down why, and stop
        status("error", 0, 0, -1, -1, String.valueOf(e));
        return;
      }
    }
  }

  // One second. False: nothing more to do.
  private boolean tick() throws IOException {
    if (mc == null) {
      long now = System.nanoTime();
      // the game needs a few seconds to make its window; then a look every 2 s
      if ((now - started) < 3000000000L || (now - lastFind) < 2000000000L) return true;
      lastFind = now;
      find();
      if (mc == null) {
        // a Java the engine starts only to check it (or anything else that
        // isn't the game) ends long before this: nothing written for it
        return (now - started) < 1800000000000L;
      }
      // only the game Havi Hub started for this run (its game folder has the
      // run's control file): the engine keeps the same environment for the
      // next games it starts, and in those the agent does nothing
      dir = new File(System.getProperty("user.dir"), "havihub-benchmark");
      // (a game started only to record what its mods do has no control file)
      if (!new File(dir, run + ".control").isFile()) return false;
      setPhase("waiting-world");
    }
    String[] control = control();
    // Havi Hub gave up on the run (and took its files): nothing more to do
    if (control == null) {
      if ("measuring".equals(phase)) finish("stopped");
      return false;
    }
    String mode = control.length > 0 ? control[0] : "auto";
    int warmup = Math.max(0, number(control, 1, 10));
    int length = Math.max(5, number(control, 2, 60));
    boolean start = has(control, "start");
    boolean stop = has(control, "stop");

    int fps = fps();
    double mspt = mspt();
    boolean inWorld = serverField != null && mspt >= 0;

    if ("done".equals(phase)) return false;
    if (stop && !"done".equals(phase)) {
      finish("stopped");
      return true;
    }
    // menu: the game counts as started once it draws (the title screen is
    // enough: Havi Hub's search for a mod that breaks the game, app/lab.js)
    boolean menu = "menu".equals(mode);
    if ("waiting-world".equals(phase) || "waiting-start".equals(phase)) {
      boolean go = "manual".equals(mode) ? start : menu ? fps > 0 : inWorld && fps >= 0;
      if (go) setPhase(warmup > 0 ? "warmup" : "measuring");
      else if ("manual".equals(mode)) phase = "waiting-start";
    } else if ("warmup".equals(phase)) {
      if ("auto".equals(mode) && !inWorld) setPhase("waiting-world");
      else if (seconds() >= warmup) setPhase("measuring");
    } else if ("measuring".equals(phase)) {
      if ("auto".equals(mode) && !inWorld) {
        finish("left-world");
        return true;
      }
      sample(fps, mspt);
      if (measured >= length) {
        finish("complete");
        return true;
      }
    }
    int left = "warmup".equals(phase) ? warmup - seconds() : "measuring".equals(phase) ? length - measured : 0;
    status(phase, Math.max(0, left), measured, fps, mspt, null);
    return true;
  }

  private void setPhase(String p) {
    phase = p;
    phaseSince = System.nanoTime();
  }

  private int seconds() {
    return (int) ((System.nanoTime() - phaseSince) / 1000000000L);
  }

  // ---------------------------------------------------------------- finding the game
  private void find() {
    List<Class<?>> known = new ArrayList<Class<?>>();
    List<Class<?>> obfuscated = new ArrayList<Class<?>>();
    for (Class<?> c : inst.getAllLoadedClasses()) {
      if (c.isArray() || c.isPrimitive() || c.isInterface()) continue;
      String n = c.getName();
      for (String k : NAMES) if (k.equals(n)) known.add(c);
      // vanilla's own names: short, in no package
      if (n.indexOf('.') < 0 && n.length() <= 4) obfuscated.add(c);
    }
    for (Class<?> c : known) if (tryClass(c)) return;
    // a game with no loader: its classes keep obfuscated names
    if (known.isEmpty()) for (Class<?> c : obfuscated) if (singletonWithFps(c) && tryClass(c)) return;
  }

  // a class with a static field of its own type (the way Minecraft keeps itself)
  private static boolean singletonWithFps(Class<?> c) {
    try {
      boolean self = false;
      boolean text = false;
      for (Field f : c.getDeclaredFields()) {
        if (Modifier.isStatic(f.getModifiers()) && f.getType() == c) self = true;
        if (!Modifier.isStatic(f.getModifiers()) && f.getType() == String.class) text = true;
      }
      return self && text;
    } catch (Throwable e) {
      return false;
    }
  }

  private boolean tryClass(Class<?> c) {
    try {
      for (Field f : c.getDeclaredFields()) {
        if (!Modifier.isStatic(f.getModifiers()) || f.getType() != c) continue;
        Object o = get(f, null);
        if (o == null) continue;
        for (Field s : c.getDeclaredFields()) {
          if (Modifier.isStatic(s.getModifiers()) || s.getType() != String.class) continue;
          Object v = get(s, o);
          if (v instanceof String && FPS.matcher((String) v).find()) {
            mc = o;
            fpsField = s;
            return true;
          }
        }
        for (Field s : c.getDeclaredFields()) {
          if (!Modifier.isStatic(s.getModifiers()) || s.getType() != int.class || !"fps".equals(s.getName())) continue;
          get(s, null);
          mc = o;
          fpsCount = s;
          return true;
        }
      }
    } catch (Throwable e) {
      // not this one
    }
    return false;
  }

  private int fps() {
    try {
      if (fpsCount != null) return fpsCount.getInt(null);
      Object v = fpsField.get(mc);
      if (v instanceof String) {
        Matcher m = FPS.matcher((String) v);
        if (m.find()) return Integer.parseInt(m.group(1));
      }
    } catch (Throwable e) {
      // gone
    }
    return -1;
  }

  // The integrated server's milliseconds per tick (average of its last 100
  // ticks), or -1 out of a singleplayer world. The server is the object one of
  // Minecraft's fields holds that keeps a long[100] of tick times and its own
  // Thread.
  private double mspt() {
    try {
      Object server = null;
      if (serverField != null) server = serverField.get(mc);
      else {
        for (Field f : mc.getClass().getDeclaredFields()) {
          if (Modifier.isStatic(f.getModifiers()) || f.getType().isPrimitive() || f.getType().isArray() || f.getType() == String.class) continue;
          Object v = get(f, mc);
          if (v == null) continue;
          Field t = ticksOf(v);
          if (t != null) {
            serverField = f;
            server = v;
            break;
          }
        }
      }
      if (server == null) return -1;
      Field t = ticksOf(server);
      if (t == null) return -1;
      long[] times = (long[]) t.get(server);
      long sum = 0;
      int n = 0;
      for (long x : times) {
        if (x > 0) {
          sum += x;
          n++;
        }
      }
      return n == 0 ? -1 : sum / (double) n / 1000000.0;
    } catch (Throwable e) {
      return -1;
    }
  }

  private Field ticksOf(Object o) {
    Class<?> start = o.getClass();
    if (serverTicks.containsKey(start)) return serverTicks.get(start);
    Field found = null;
    boolean thread = false;
    for (Class<?> c = start; c != null && c != Object.class && found == null; c = c.getSuperclass()) {
      Field ticks = null;
      for (Field f : c.getDeclaredFields()) {
        if (Modifier.isStatic(f.getModifiers())) continue;
        if (f.getType() == Thread.class) thread = true;
        if (f.getType() == long[].class && ticks == null) {
          try {
            Object v = get(f, o);
            if (v instanceof long[] && ((long[]) v).length == 100) ticks = f;
          } catch (Throwable e) {
            // next
          }
        }
      }
      if (ticks != null) found = ticks;
    }
    if (found != null && !thread) {
      // the Thread field may be in a class above the one with the tick times
      for (Class<?> c = start; c != null && c != Object.class && !thread; c = c.getSuperclass()) {
        for (Field f : c.getDeclaredFields()) if (!Modifier.isStatic(f.getModifiers()) && f.getType() == Thread.class) thread = true;
      }
    }
    Field r = found != null && thread ? found : null;
    serverTicks.put(start, r);
    if (r != null) ticksField = r;
    return r;
  }

  // A field's value, opening its package to this agent when Java's modules
  // keep it closed (Forge and NeoForge load the game as a module)
  private Object get(Field f, Object o) throws Exception {
    try {
      f.setAccessible(true);
    } catch (RuntimeException e) {
      open(f.getDeclaringClass());
      f.setAccessible(true);
    }
    return f.get(o);
  }

  private void open(Class<?> c) {
    try {
      Method getModule = Class.class.getMethod("getModule");
      Object module = getModule.invoke(c);
      Object mine = getModule.invoke(Agent.class);
      String pkg = c.getName().lastIndexOf('.') < 0 ? "" : c.getName().substring(0, c.getName().lastIndexOf('.'));
      Class<?> moduleClass = Class.forName("java.lang.Module");
      Method redefine = Instrumentation.class.getMethod("redefineModule", moduleClass, java.util.Set.class, Map.class, Map.class, java.util.Set.class, Map.class);
      redefine.invoke(inst, module, Collections.emptySet(), Collections.emptyMap(), Collections.singletonMap(pkg, Collections.singleton(mine)), Collections.emptySet(), Collections.emptyMap());
    } catch (Throwable e) {
      // Java 8 (no modules), or it can't be opened
    }
  }

  // ---------------------------------------------------------------- measuring
  private void sample(int fps, double mspt) throws IOException {
    if (!headerWritten) header();
    long count = 0;
    long time = 0;
    for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
      count += Math.max(0, gc.getCollectionCount());
      time += Math.max(0, gc.getCollectionTime());
    }
    long dCount = gcCount < 0 ? 0 : count - gcCount;
    long dTime = gcTime < 0 ? 0 : time - gcTime;
    gcCount = count;
    gcTime = time;
    MemoryUsage heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
    StringBuilder s = new StringBuilder(160);
    s.append("{\"type\":\"s\",\"t\":").append(measured + 1);
    s.append(",\"fps\":").append(fps);
    s.append(",\"mspt\":").append(mspt < 0 ? "null" : String.format(java.util.Locale.ROOT, "%.3f", mspt));
    s.append(",\"heap\":").append(heap.getUsed() / 1048576L);
    s.append(",\"heapCommitted\":").append(heap.getCommitted() / 1048576L);
    s.append(",\"gc\":").append(dCount).append(",\"gcMs\":").append(dTime);
    s.append(",\"cpu\":").append(cpu("getProcessCpuLoad"));
    s.append(",\"sysCpu\":").append(cpu("getSystemCpuLoad"));
    s.append(",\"threads\":").append(ManagementFactory.getThreadMXBean().getThreadCount());
    s.append("}\n");
    write(s.toString());
    measured++;
  }

  // 0–100, or null when this Java can't tell
  private static String cpu(String method) {
    try {
      Object bean = ManagementFactory.getOperatingSystemMXBean();
      Class<?> c = Class.forName("com.sun.management.OperatingSystemMXBean");
      if (!c.isInstance(bean)) return "null";
      double v = ((Number) c.getMethod(method).invoke(bean)).doubleValue();
      return v < 0 ? "null" : String.format(java.util.Locale.ROOT, "%.1f", v * 100);
    } catch (Throwable e) {
      return "null";
    }
  }

  private void header() throws IOException {
    headerWritten = true;
    glDriver = glDriver();
    StringBuilder s = new StringBuilder(1024);
    s.append("{\"type\":\"header\"");
    for (String k : new String[] {"java.version", "java.vendor", "java.vendor.version", "java.vm.info", "java.vm.name", "java.vm.vendor", "java.vm.version", "java.runtime.name", "java.runtime.version", "os.name", "os.version", "os.arch"}) {
      s.append(",\"").append(k).append("\":").append(json(System.getProperty(k, "")));
    }
    s.append(",\"processors\":").append(Runtime.getRuntime().availableProcessors());
    s.append(",\"maxHeap\":").append(Runtime.getRuntime().maxMemory() / 1048576L);
    s.append(",\"gcs\":[");
    boolean first = true;
    for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
      s.append(first ? "" : ",").append(json(gc.getName()));
      first = false;
    }
    s.append("],\"jvmArgs\":[");
    first = true;
    for (String a : ManagementFactory.getRuntimeMXBean().getInputArguments()) {
      // nothing that could carry a secret
      if (a.toLowerCase(java.util.Locale.ROOT).matches(".*(token|password|secret|session|auth).*")) continue;
      s.append(first ? "" : ",").append(json(a));
      first = false;
    }
    s.append("],\"game\":").append(json(mc.getClass().getName()));
    s.append(",\"server\":").append(serverField != null);
    s.append(",\"glDriver\":").append(json(glDriver));
    s.append("}\n");
    write(s.toString());
  }

  // Linux: the graphics driver this game draws with, by the libraries it loaded
  private static String glDriver() {
    File maps = new File("/proc/self/maps");
    if (!maps.isFile()) return "";
    try {
      String text = new String(readAll(maps), StandardCharsets.UTF_8);
      if (text.contains("libnvidia-glcore") || text.contains("libnvidia-eglcore")) return "nvidia";
      for (String d : new String[] {"radeonsi", "iris", "crocus", "i965", "nouveau", "zink", "llvmpipe", "swrast", "virtio_gpu"}) {
        if (text.contains("/" + d + "_dri")) return d;
      }
      if (text.contains("libgallium")) return "mesa";
    } catch (IOException e) {
      // unknown
    }
    return "";
  }

  private void finish(String reason) throws IOException {
    if (headerWritten) write("{\"type\":\"end\",\"reason\":" + json(reason) + ",\"seconds\":" + measured + "}\n");
    if (out != null) out.close();
    out = null;
    phase = "done";
    status("done", 0, measured, fps(), mspt(), reason);
  }

  // ---------------------------------------------------------------- files
  private void write(String line) throws IOException {
    if (out == null) out = new FileOutputStream(new File(dir, run + ".jsonl"), true);
    out.write(line.getBytes(StandardCharsets.UTF_8));
    out.flush();
  }

  private void status(String p, int left, int seconds, int fps, double mspt, String note) {
    if (dir == null) return;
    StringBuilder s = new StringBuilder(200);
    s.append("{\"phase\":").append(json(p)).append(",\"left\":").append(left).append(",\"seconds\":").append(seconds);
    s.append(",\"fps\":").append(fps).append(",\"mspt\":").append(mspt < 0 ? "null" : String.format(java.util.Locale.ROOT, "%.3f", mspt));
    s.append(",\"server\":").append(serverField != null && mspt >= 0);
    if (note != null) s.append(",\"note\":").append(json(note));
    s.append(",\"at\":").append(System.currentTimeMillis()).append("}");
    File tmp = new File(dir, run + ".status.tmp");
    try {
      FileOutputStream o = new FileOutputStream(tmp);
      try {
        o.write(s.toString().getBytes(StandardCharsets.UTF_8));
      } finally {
        o.close();
      }
      File target = new File(dir, run + ".status.json");
      if (!tmp.renameTo(target)) {
        target.delete();
        tmp.renameTo(target);
      }
    } catch (IOException e) {
      // next second
    }
  }

  private String[] control() {
    File f = new File(dir, run + ".control");
    try {
      String text = new String(readAll(f), StandardCharsets.UTF_8).trim();
      return text.isEmpty() ? new String[0] : text.split("\\s+");
    } catch (IOException e) {
      return f.exists() ? new String[0] : null;
    }
  }

  private static int number(String[] a, int i, int dflt) {
    try {
      return a.length > i ? Integer.parseInt(a[i]) : dflt;
    } catch (NumberFormatException e) {
      return dflt;
    }
  }

  private static boolean has(String[] a, String word) {
    for (String x : a) if (word.equals(x)) return true;
    return false;
  }

  private static byte[] readAll(File f) throws IOException {
    FileInputStream in = new FileInputStream(f);
    try {
      java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
      byte[] buf = new byte[65536];
      int n;
      while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
      return b.toByteArray();
    } finally {
      in.close();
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
