// What counts as a setting that runs or loads something in a profile someone
// shared (src/main/prism/launchsettings.js): each name in the lists is there
// for a reason, so none can go without this noticing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { riskyLaunchSettings } = require('../src/main/prism/launchsettings');

const profile = (values) => ({ get: (k, or) => (k in values ? values[k] : or) });

test('every Java option that loads or runs something else is told', () => {
  for (const option of ['-javaagent:a.jar', '-agentpath:a', '-agentlib:a', '-Xruna', '-XX:OnError=a', '-XX:OnOutOfMemoryError=a', '-XX:VMOptionsFile=a', '-XX:Flags=a', '-Xbootclasspath/a:a', '@a']) {
    assert.deepEqual(riskyLaunchSettings(profile({ OverrideJavaArgs: 'true', JvmArgs: `-Xmx4G ${option}` })).map((f) => f.key), ['JvmArgs'], option);
  }
  assert.deepEqual(riskyLaunchSettings(profile({ OverrideJavaArgs: 'true', JvmArgs: '-Xmx4G -XX:+UseG1GC -Da=b@c' })), []);
});

test('every variable that makes Java or the system load something else is told', () => {
  for (const name of ['LD_PRELOAD', 'LD_LIBRARY_PATH', 'LD_AUDIT', 'DYLD_INSERT_LIBRARIES', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS', 'PATH', 'BASH_ENV', 'GTK_MODULES']) {
    assert.deepEqual(riskyLaunchSettings(profile({ OverrideEnv: 'true', Env: JSON.stringify({ [name]: 'a' }) })).map((f) => f.key), [`Env ${name}`], name);
  }
  assert.deepEqual(riskyLaunchSettings(profile({ OverrideEnv: 'true', Env: JSON.stringify({ MESA_GL_VERSION_OVERRIDE: '4.5' }) })), []);
});
