# Blind Skill Rolls

[![stable](https://img.shields.io/github/v/release/Flashiiio/blind-skill-rolls.svg?label=stable&display_name=tag&sort=date&cacheSeconds=3600&_=20260302)](https://github.com/Flashiiio/blind-skill-rolls/releases/latest) ![downloads](https://img.shields.io/github/downloads/Flashiiio/blind-skill-rolls/blind-skill-rolls.zip?label=downloads&displayAssetName=false) ![license](https://img.shields.io/github/license/Flashiiio/blind-skill-rolls?label=license) [![discord](https://img.shields.io/badge/discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/upVqdYqg4p)

Blind Skill Rolls gives you much finer control over what players are allowed to learn from rolls, chat messages, and NPC presentation in dnd5e.

The module is built for tables that want secret information to stay secret. Instead of relying on manual roll-mode changes every time, you can define how the game should handle selected skills, ability checks, saving throws, death saves, hidden NPCs, and masked identities. The result is a cleaner hidden-information workflow, less accidental metagaming, and more tension at the table.

The main features are described below, followed by additional helpers for hidden NPCs, name masking, chat privacy, and integrations.

## 🎲 Blind and private rolls per skill, ability check, and save

At its core, Blind Skill Rolls lets you decide that specific skill checks, ability checks, and saving throws should no longer behave like ordinary public rolls. You can configure each skill, each ability check, and each ability save individually and decide whether it is rolled as a **Blind GM Roll** or a **Private GM Roll**. Each of the three groups has its own switch. That makes it much easier to keep checks like Insight, Investigation, Perception, or Stealth as well as important defensive saves under tighter control without changing the roll mode by hand every time. Blind and Private are handled as separate modes, so you can decide exactly how much the roller should still be allowed to see.

[Blind & Private Rolls – Visibility Matrix](https://github.com/Flashiiio/blind-skill-rolls/wiki/Blind-&-Private-Rolls-%E2%80%93-Visibility-Matrix)

## 💀 Death save privacy

Death saves get dedicated handling and can be left to the roller's own choice of roll mode, limited to the GM and the roller, or fully blind. That allows them to stay uncertain and dramatic when that is the tone you want for your table. The death save counters on character sheets follow the chosen mode, so the outcome is not exposed somewhere else: in blind mode no player sees them, in private mode only the owners of the character do.

## 👻 Hidden NPC support

Sometimes the secret is not just the roll result, but the acting creature itself. When the GM rolls for a hidden NPC token, the roll is always a **Blind GM Roll**. This applies to skill checks, saving throws, ability checks, tool checks, attack rolls, damage rolls, and related item or activity cards, so hidden enemies, unseen observers, or ambushers do not accidentally reveal themselves through a leftover roll mode. A player who rolls for a hidden creature of their own gets Blind GM Roll preselected and can still change it.

## 🎭 NPC masking and reveal control

NPC names can be hidden from players and replaced with a placeholder until you decide otherwise. This is useful for unidentified creatures, disguised characters, suspicious strangers, or any situation where the real name should not be visible yet.

Name masking goes beyond a simple text swap. Reveal controls let the GM decide when a name becomes visible: temporary reveal can be handled per token, while permanent reveal can be toggled for the NPC more broadly. Reveal state stays consistent across chat cards (name, portrait, target names, and the initiative text), the combat tracker, and Combat Tracker Dock. The Actors sidebar is not masked: a player who may see an actor there sees its name.

## 💬 Chat privacy tools

Beyond changing roll modes, several chat privacy helpers reduce accidental leaks. Foreign blind or secret messages can be hidden from players who are not meant to see them. Dice sounds from other users’ secret rolls can be suppressed, so players do not constantly get audio feedback for things they should not notice. Public GM rolls can additionally be sanitized for players, with an optional exception for trusted users: the formula, the dice breakdown, and the highlighting of a natural 20 or 1 are removed and only the total stays. With Dice So Nice, players see the dice of such a roll without faces.

## 👁️ Reveal to roller

When a blind skill roll should remain hidden at first but later be shown to the player who made it, a dedicated **Reveal to roller** option is available in the chat message context menu. This way the original blind behavior is preserved during the roll, and the result can be selectively shown to the original player afterward without revealing it to everyone else.

## ⚡ Fast Forward support

Dedicated **Fast Forward** controls let you choose which roll types should skip the roll configuration dialog, separately for GMs and players. This can be configured for attack rolls, damage rolls, ability checks, saving throws, skill checks, and tool checks, keeping the roll flow fast while still preserving the privacy rules defined here.

## 🎨 Chat card colors

To make different roll modes easier to tell apart at a glance, custom background colors can be applied to secret chat cards: one color for every **blind** card, one for every **whispered** card, which includes Private GM Rolls and ordinary whispers. Both colors are configurable to match your table’s preferences or the visual language of your other modules. Especially helpful when scanning chat for hidden information and wanting to immediately recognize which messages are blind, which are private, and which are normal public output.

## 🩺 Troubleshooter

The GM finds a **Troubleshooter** in the module settings. It shows the versions in use, the BSR settings, the MidiQOL settings BSR works with, and the warnings and errors that concern BSR, and it exports all of that as a file for a bug report. User names, the world name, and the server address are removed from the export where they can be recognised; messages of other modules can still contain names, so look through the file before you attach it to a public issue.

Other modules and macros reach the same functions through `game.modules.get("blind-skill-rolls").api` (`open()`, `export()`, `clearLog()`, `buildReportObject()`, `capture()`).

## 🔒 What this module is not

Blind Skill Rolls keeps secrets out of sight in the Foundry interface. It is not an access control: Foundry sends every chat message, actor, and token to every connected client, and a player who opens the browser console can read that data or send a roll with another roll mode. The module prevents accidental metagaming at a table that plays fair; it cannot stop a player who deliberately looks behind the interface.

## 🌍 Localization

Included languages are English, German, French, Spanish, Italian, Polish, and Russian.

## 📋 Requirements

- Foundry VTT **v14** (14.367 or later, which dnd5e 6 itself requires; developed and tested with **14.371**)
- **dnd5e 6.0.0** or later (developed and tested with **6.1.2**)

## 🧩 Compatible modules

- **Dice So Nice**
- **MidiQOL** (blind roll lists and fast-forward settings are kept in sync)
- **Combat Tracker Dock**
- **Tidy 5e Sheets**

## 📦 Installation

Manifest URL:

`https://github.com/Flashiiio/blind-skill-rolls/releases/latest/download/module.json`

## 💁 Support

Issues and feedback:

`https://github.com/Flashiiio/blind-skill-rolls/issues`

Discord:

`https://discord.gg/upVqdYqg4p`

