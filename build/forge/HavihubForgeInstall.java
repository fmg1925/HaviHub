// Forge's and NeoForge's install step, run by Havi Hub outside the game's
// sandbox: ForgeWrapper's own Installer (getData, then install), as
// ForgeWrapper's Main does it before it starts the game. The install step
// makes the patched game jar in the shared libraries folder, which the
// sandbox keeps read-only. Nothing of the game, and no mod, is loaded.
//
// Built for Java 8 (scripts/build-forge-runner.mjs), so that any Java a
// profile uses can run it; the class goes into src/main/prism/forgerunner.js.
//
// java -cp <dir> HavihubForgeInstall <ForgeWrapper.jar> <installer.jar> <libraries> <minecraft client.jar>
import java.io.File;
import java.lang.reflect.InvocationTargetException;
import java.net.URL;
import java.net.URLClassLoader;

public class HavihubForgeInstall {
  public static void main(String[] a) throws Throwable {
    if (a.length != 4) {
      System.err.println("usage: HavihubForgeInstall <ForgeWrapper.jar> <installer.jar> <libraries> <client.jar>");
      System.exit(2);
    }
    File wrapper = new File(a[0]).getAbsoluteFile();
    File installer = new File(a[1]).getAbsoluteFile();
    File libraries = new File(a[2]).getAbsoluteFile();
    File minecraft = new File(a[3]).getAbsoluteFile();
    // the same class loader ForgeWrapper makes: its jar and the installer's,
    // over the platform's classes (on Java 8, the boot ones)
    URLClassLoader cl = new URLClassLoader(new URL[] { wrapper.toURI().toURL(), installer.toURI().toURL() }, ClassLoader.getSystemClassLoader().getParent());
    try {
      Class<?> c = cl.loadClass("io.github.zekerzhayard.forgewrapper.installer.Installer");
      c.getMethod("getData", File.class).invoke(null, libraries);
      Object ok = c.getMethod("install", File.class, File.class, File.class).invoke(null, libraries, minecraft, installer);
      System.exit(Boolean.TRUE.equals(ok) ? 0 : 1);
    } catch (InvocationTargetException e) {
      throw e.getCause();
    }
  }
}
