// A shortcut asked to start an instance (--launch <id>): Havi Hub comes to the
// front on that instance's page and starts it from there (the renderer takes
// the request with 'app.takePendingLaunch').
const events = require('./events');
const tray = require('./tray');

let pendingLaunch = null;

function launchArg(argv) {
  const i = (argv || []).indexOf('--launch');
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

function launchFromArgs(argv) {
  const id = launchArg(argv);
  if (!id) return false;
  pendingLaunch = { id, at: Date.now() };
  tray.showWindow();
  events.emit('app:launch-request', { id });
  return true;
}

// the instance a shortcut asked to start (taken once)
function takePendingLaunch() {
  const p = pendingLaunch;
  pendingLaunch = null;
  return p && Date.now() - p.at < 5 * 60 * 1000 ? p.id : null;
}

module.exports = { launchFromArgs, takePendingLaunch };
