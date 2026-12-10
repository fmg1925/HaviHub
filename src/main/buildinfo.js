// Values given to the app when it is built (scripts/build.mjs), taken from the
// build's environment so they are not kept in the source code:
//   HAVIHUB_CF_KEY          the API key Havi Hub uses with CurseForge
//   HAVIHUB_DISCORD_APP_ID  the id of Havi Hub's application on Discord (public;
//                           without it, DISCORD_APP_ID below is used)
// Empty in a build made without them, and when the code runs as it is (tests).
/* eslint-disable no-undef */
const CF_BUILD_KEY = typeof __CF_BUILD_KEY__ !== 'undefined' ? __CF_BUILD_KEY__ : '';

// Havi Hub's application on Discord (Rich Presence). An application id is
// public, not a secret. A build can still override it.
const DISCORD_DEFAULT_ID = '1580438638322262099';
const DISCORD_APP_ID = (typeof __DISCORD_APP_ID__ !== 'undefined' && __DISCORD_APP_ID__) || DISCORD_DEFAULT_ID;

module.exports = { CF_BUILD_KEY, DISCORD_APP_ID };
