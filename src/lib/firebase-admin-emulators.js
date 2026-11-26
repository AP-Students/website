import config from "../../firebase.emulator.json" with { type: "json" };

/** Resolve the two Admin SDK hosts against the same suite as the web SDK.
 * @param {Record<string, string | undefined>} settings
 */
export function adminEmulatorHosts(settings) {
  const { auth, firestore } = config.emulators;
  const hosts = {
    FIREBASE_AUTH_EMULATOR_HOST: `${auth.host}:${auth.port}`,
    FIRESTORE_EMULATOR_HOST: `${firestore.host}:${firestore.port}`,
  };
  for (const [key, host] of Object.entries(hosts)) {
    if (settings[key] !== undefined && settings[key] !== host) {
      throw new Error(`${key} must match firebase.emulator.json (${host})`);
    }
  }
  return hosts;
}
