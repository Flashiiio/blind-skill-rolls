
// =====================================================================
//  Base Document
// =====================================================================

interface FoundryDocument {
  readonly id: string;
  readonly uuid: string;
  readonly documentName: string;
  readonly parent: FoundryDocument | null;
  readonly flags: Record<string, Record<string, unknown>>;
  getFlag(scope: string, key: string): unknown;
  setFlag(scope: string, key: string, value: unknown): Promise<void>;
  update(data: Record<string, unknown>, context?: Record<string, unknown>): Promise<this>;
}

// =====================================================================
//  Collection
// =====================================================================

interface FoundryCollection<T> {
  get(id: string): T | undefined;
  values(): IterableIterator<T>;
  forEach(fn: (item: T) => void): void;
}

// =====================================================================
//  Document Types
// =====================================================================

interface User extends FoundryDocument {
  readonly isGM: boolean;
  readonly isActiveGM: boolean;
  readonly role: number;
  readonly active: boolean;
  readonly name: string;
  /** Whether the user holds a permission from "Configure Permissions", e.g. `SETTINGS_MODIFY`. */
  can(permission: string): boolean;
}

interface Actor extends FoundryDocument {
  readonly name: string;
  readonly type: "character" | "npc" | string;
  readonly token: TokenDocument | null;
  readonly isToken: boolean;
  /** No member of Foundry v14 actors (`baseActor` belongs to the token document); only read as a fallback. */
  readonly baseActor?: Actor | null;
  readonly isOwner: boolean;
}

interface TokenDocument extends FoundryDocument {
  readonly name: string;
  readonly hidden: boolean;
  readonly actor: Actor | null;
}

interface Speaker {
  actor?: string | null;
  token?: string | null;
  scene?: string | null;
  alias?: string | null;
}

/** Where BSR looks for the skill or ability of a roll when the message does not name it. */
interface ChatMessageRollDetails {
  skillId?: string;
  skill?: string;
  abilityId?: string;
  ability?: string;
  context?: { ability?: string };
}

interface ChatMessageRoll {
  readonly options: ChatMessageRollDetails;
  readonly data: ChatMessageRollDetails;
}

interface ChatMessage extends FoundryDocument {
  readonly author: User | null;
  /** No member of Foundry v14 or dnd5e 6 messages (the getter is `speakerActor`); only read as a fallback. */
  readonly actor?: Actor | null;
  readonly speakerActor: Actor | null;
  readonly blind: boolean;
  readonly whisper: string[];
  readonly rolls: ChatMessageRoll[];
  readonly isRoll: boolean;
  /** Whether the current user may see the content: false for a roll that is blind or whispered to others. */
  readonly isContentVisible: boolean;
  /** One of `CONST.CHAT_MESSAGE_STYLES`. */
  readonly style: number;
  readonly flavor: string;
  readonly speaker: Speaker;
  readonly apps?: Record<string, { render?: () => unknown }>;
  readonly _stats?: { modifiedTime?: number | null };
  updateSource(data: Record<string, unknown>): void;
  /** dnd5e `ChatMessage5e`: the actor and token the card belongs to. */
  getAssociatedActor?(): Actor | null | undefined;
  getAssociatedToken?(): TokenDocument | null | undefined;
}

/** The raw creation data `preCreateChatMessage` receives next to the document. */
interface ChatMessageCreateData {
  author?: string | User | null;
  speaker?: Speaker | null;
}

declare class ChatMessageClass {
  static getWhisperRecipients(name: string): User[];
  /** The speaker a message of this actor gets: its controlled token, else its token on the viewed scene. */
  static getSpeaker(options?: { actor?: Actor | null; token?: TokenDocument | null; alias?: string }): Speaker;
  static updateDocuments(updates: Record<string, unknown>[], operation?: Record<string, unknown>): Promise<unknown>;
}

interface Scene extends FoundryDocument {
  readonly id: string;
}

interface Combatant extends FoundryDocument {
  readonly token: TokenDocument | null;
  readonly actor: Actor | null;
  readonly name: string;
  readonly sceneId: string | null;
  readonly tokenId: string | null;
  readonly combat: Combat | null;
}

interface Combat extends FoundryDocument {
  readonly combatants: FoundryCollection<Combatant>;
  readonly scene: Scene | null;
}

// =====================================================================
//  Settings
// =====================================================================

interface SettingConfig {
  name?: string;
  hint?: string;
  scope?: "client" | "world";
  config?: boolean;
  type?: typeof String | typeof Number | typeof Boolean | typeof Object | typeof Array;
  choices?: Record<string, string>;
  default?: unknown;
  onChange?: (value: unknown) => void;

  readonly namespace?: string;
  readonly key?: string;
}

interface MenuConfig {
  name?: string;
  label?: string;
  hint?: string;
  icon?: string;
  type: new (...args: unknown[]) => unknown;
  restricted?: boolean;
}

interface ClientSettings {
  register(namespace: string, key: string, data: SettingConfig): void;
  registerMenu(namespace: string, key: string, data: MenuConfig): void;
  get(namespace: string, key: string): unknown;
  set(namespace: string, key: string, value: unknown): Promise<unknown>;

  readonly settings: Map<string, SettingConfig>;
  readonly storage: { get(scope: "world"): WorldSettingsCollection | undefined };
}

// =====================================================================
//  Localization
// =====================================================================

interface Localization {
  localize(key: string): string;
  format(key: string, data?: Record<string, unknown>): string;
  has(key: string, fallback?: boolean): boolean;
  readonly lang: string;
}

// =====================================================================
//  Socket
// =====================================================================

interface FoundrySocket {
  emit(eventName: string, data?: unknown): void;
  /** As with hooks, a listener declares the payload it expects; what arrives is whatever a client sent. */
  on(eventName: string, callback: (...args: any[]) => void): void;
}

// =====================================================================
//  Notifications
// =====================================================================

interface Notifications {
  info(message: string, options?: Record<string, unknown>): void;
  error(message: string, options?: Record<string, unknown>): void;
}

// =====================================================================
//  Module
// =====================================================================

interface FoundryModule {
  readonly id: string;
  readonly title: string;
  readonly version: string;
  readonly active: boolean;
  readonly compatibility: { verified?: string; minimum?: string; maximum?: string } | null;
  api?: Record<string, unknown>;
}

// =====================================================================
//  Combat Tracker Dock
// =====================================================================

interface CombatDock {
  readonly element: HTMLElement | null;
  readonly rendered: boolean;
  setupCombatants(): void;
  updateCombatants(): void;
  autosize(): void;
  render(force?: boolean): void;
}

// =====================================================================
//  Chat Sidebar
// =====================================================================

interface ChatSidebar {
  readonly element: HTMLElement | null;
  readonly rendered?: boolean;
  /** The popped-out instance of the chat log, if any. It loads its message batches independently of the sidebar log. */
  readonly popout?: ChatSidebar | null;
  render(): Promise<unknown>;
  updateMessage?(message: ChatMessage): Promise<void>;
}

interface SettingDocument {
  readonly id: string;
  readonly key: string;
  readonly value: unknown;
  /** Set for user-scoped settings only. */
  readonly user?: string | null;
  readonly _stats?: { modifiedTime?: number | null };
  delete(): Promise<unknown>;
}

/** `game.settings.storage.get("world")`: the Setting documents stored in the world database. */
interface WorldSettingsCollection {
  /** The first stored document with this full key (`<namespace>.<key>`); Foundry resolves a setting through it. */
  getSetting(key: string, user?: string | null): SettingDocument | undefined;
  filter(predicate: (setting: SettingDocument) => boolean): SettingDocument[];
}

// =====================================================================
//  Combat Tracker UI
// =====================================================================

interface CombatTrackerUI {
  render(force?: boolean): void;
}

// =====================================================================
//  game
// =====================================================================

interface Game {
  readonly user: User | null;
  readonly users: FoundryCollection<User> & {
    /** The one active GM user Foundry designates for work that must run on a single client. */
    readonly activeGM: User | null;
    /** The one user Foundry designates among those matching the condition (highest role, then id). */
    getDesignatedUser(condition: (user: User) => boolean): User | null;
  };
  readonly settings: ClientSettings;
  readonly i18n: Localization;
  readonly modules: FoundryCollection<FoundryModule>;
  readonly messages: FoundryCollection<ChatMessage>;
  readonly actors: FoundryCollection<Actor>;
  readonly combat: Combat | null;
  readonly system: { readonly id: string; readonly title: string; readonly version: string };
  readonly world: { readonly id: string; readonly title: string } | undefined;
  readonly version: string;
  readonly socket: FoundrySocket | null;
  readonly build?: string | null;
  readonly release?: Record<string, unknown> | null;
}

declare const game: Game;

// =====================================================================
//  Hooks
// =====================================================================

type HookCallback = (...args: any[]) => void | boolean | Promise<void>;

interface HooksAPI {
  on(hook: string, callback: HookCallback): number;
  once(hook: string, callback: HookCallback): number;
  off(hook: string, idOrCallback: number | HookCallback): void;
}

declare const Hooks: HooksAPI;

// =====================================================================
//  CONST
// =====================================================================

interface FoundryCONST {
  readonly USER_ROLES: {
    readonly NONE: 0;
    readonly PLAYER: 1;
    readonly TRUSTED: 2;
    readonly ASSISTANT: 3;
    readonly GAMEMASTER: 4;
  };
  readonly CHAT_MESSAGE_STYLES: {
    readonly OTHER: 0;
    readonly OOC: 1;
    readonly IC: 2;
    readonly EMOTE: 3;
  };
}

declare const CONST: FoundryCONST;

// =====================================================================
//  CONFIG
// =====================================================================

interface DND5ESkillEntry {
  readonly label: string;
}

interface DND5EAbilityEntry {
  readonly label: string;
}

interface DND5EConfig {
  readonly skills: Record<string, DND5ESkillEntry>;
  readonly abilities: Record<string, DND5EAbilityEntry>;
  [key: string]: unknown;
}

interface FoundryCONFIG {
  readonly DND5E: DND5EConfig;
  /** Paths of the core interface sounds; `dice` is the sound Foundry plays for a roll. */
  readonly sounds?: { dice?: string };
  combatTrackerDock?: {
    CombatantPortrait?: new (...args: unknown[]) => unknown;
  };
  [key: string]: unknown;
}

declare const CONFIG: FoundryCONFIG;

// =====================================================================
//  dnd5e roll workflow (arguments of the roll hooks)
// =====================================================================

/**
 * dnd5e `BasicRollProcessConfiguration` of a skill, ability-check, or saving-throw roll, whose subject is the actor.
 * dnd5e 6.1.2 itself takes the roll mode from the message configuration; `rollMode` and `dialog` are only written by BSR.
 */
interface RollProcessConfig {
  subject?: Actor | null;
  rollMode?: string;
  dialog?: { rollMode?: string } | null;
}

/** dnd5e `BasicRollDialogConfiguration`: `options.default.rollMode` preselects the roll mode in the dialog. */
interface RollDialogConfig {
  options?: { default?: { rollMode?: string } };
}

/** dnd5e message configuration of a roll or of an activity or item card: `rollMode` is the mode the message is created with. */
interface RollMessageConfig {
  rollMode?: string;
}

// =====================================================================
//  Context menus
// =====================================================================

/** An entry of `foundry.applications.ux.ContextMenu`, as collected by the `get*ContextOptions` hooks. */
interface ContextMenuEntry {
  label?: string;
  /** Predecessor of `label`, still accepted by Foundry v14. */
  name?: string;
  icon?: string;
  visible?: boolean | ((target: HTMLElement) => boolean);
  /** Predecessor of `visible`, still accepted by Foundry v14. */
  condition?: (target: HTMLElement) => boolean;
  onClick?: (event: Event, target: HTMLElement) => unknown;
}

// =====================================================================
//  ui
// =====================================================================

interface FoundryUI {
  readonly notifications: Notifications;
  readonly chat: ChatSidebar | null;
  readonly combat: CombatTrackerUI | null;
  readonly combatDock: CombatDock | null;
}

declare const ui: FoundryUI;

// =====================================================================
//  canvas
// =====================================================================

interface FoundryCanvas {
  readonly scene: Scene | null;
}

declare const canvas: FoundryCanvas;

// =====================================================================
//  ChatMessage (global class reference)
// =====================================================================

declare const ChatMessage: typeof ChatMessageClass;

// =====================================================================
//  fromUuidSync
// =====================================================================

declare function fromUuidSync(uuid: string, options?: Record<string, unknown>): FoundryDocument | null;

// =====================================================================
//  foundry namespace
// =====================================================================

interface ApplicationV2Options {
  id?: string;
  classes?: string[];
  window?: { title?: string; icon?: string; resizable?: boolean };
  position?: { width?: number | "auto"; height?: number | "auto" };
  /** `data-action` handlers; Foundry calls them with the application as `this`. */
  actions?: Record<string, (event: Event, target: HTMLElement) => void | Promise<void>>;
  [key: string]: unknown;
}

interface ApplicationV2Parts {
  [key: string]: { template: string };
}

declare class ApplicationV2Base {
  static DEFAULT_OPTIONS: ApplicationV2Options;
  static PARTS: ApplicationV2Parts;

  readonly element: HTMLElement;
  render(options?: { force?: boolean }): void;
  close(options?: Record<string, unknown>): Promise<void>;

  _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>>;
  _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void;
}

type HandlebarsApplicationMixinReturn = typeof ApplicationV2Base;

declare namespace foundry {
  namespace applications {
    namespace api {
      const ApplicationV2: typeof ApplicationV2Base;
      function HandlebarsApplicationMixin<T extends abstract new (...args: any[]) => any>(
        base: T
      ): T & HandlebarsApplicationMixinReturn;
    }
    /** Manager of detached application windows (Foundry 14); its queries cover the main window too. */
    const detached: {
      querySelectorAll(selector: string): Element[];
    } | undefined;
    namespace ux {
      class FormDataExtended {
        constructor(form: HTMLFormElement, options?: Record<string, unknown>);
        readonly object: Record<string, unknown>;
      }
    }
  }

  namespace audio {
    class AudioHelper {
      static play(data: { src: string; volume?: number; loop?: boolean } | string, socketOptions?: boolean | Record<string, unknown>): Promise<Sound | null>;
    }

    class Sound {
      readonly src: string;
      play(options?: Record<string, unknown>): unknown;
    }
  }
}
