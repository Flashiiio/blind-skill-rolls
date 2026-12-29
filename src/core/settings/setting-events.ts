/**
 * Calls the handler whenever a setting document changes. Foundry creates the document on the first save of a setting
 * (`createSetting`), updates it on every later save (`updateSetting`), and a deleted document puts the setting back to
 * its default (`deleteSetting`). Listening to `updateSetting` alone misses the first save in a world.
 * `changedHere` tells whether this client made the change; Foundry passes the acting user as the last hook argument.
 */
export function onSettingChange(handler: (key: string, changedHere: boolean) => void): void {
  for (const hook of ["createSetting", "updateSetting", "deleteSetting"]) {
    Hooks.on(hook, (setting: SettingDocument, ...rest: unknown[]) => handler(setting.key, rest.at(-1) === game.user?.id));
  }
}

/** Whether the current user is a GM who may change world settings. */
export function mayWriteWorldSettings(): boolean {
  try { return game.user?.isGM === true && game.user.can("SETTINGS_MODIFY"); } catch { return false; }
}

/**
 * Whether this client is the one that writes world settings on its own initiative when a world loads (world data
 * repairs, the first MidiQOL sync). Later syncs are written by the client that made the change instead: that client is
 * certainly running, while the designated one may be a throttled background tab.
 * Foundry designates one user among the active GMs who may change settings, so two GM clients never run the same
 * write at the same time and an Assistant GM without that permission is skipped.
 */
export function isDesignatedSettingsWriter(): boolean {
  try {
    const me = game.user;
    if (me?.isGM !== true) return false;
    return game.users.getDesignatedUser(user => user.active && user.isGM && user.can("SETTINGS_MODIFY"))?.id === me.id;
  } catch { return false; }
}
