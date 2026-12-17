// Whether the first-start welcome (components/Welcome.jsx) is due: a new
// installation, with no layout chosen yet. The layout is all it asks.
export function needsWelcome(config) {
  if (!config || config.welcomeDone) return false;
  return !config.layout;
}

// What the welcome no longer asks, saved as it comes (Ajustes → Privacidad
// changes either): what mods do is noted in every profile, and Havikun's
// channels on the Home page load only when one is opened.
export const WELCOME_DEFAULTS = {
  activity: { activityAll: true, activityAsked: true },
  social: { socialAutoload: false, socialAsked: true },
};
