// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// The state contract of token-usage-hub: the values its band reads while drawing. `expanded` and
// `hidden` are per session and written only by a press of the band's toggle or by /hud; `pills`
// is written only by a press of the card's "Visible bars" toggles or by /hud toggle, and is kept
// for the next sessions in the mod's own store as four booleans.

/** One of the band's on/off switches. */
export type HudSwitch = boolean

/** Which of the desktop band's four bottom pills show (and the terminal row's matching parts). */
export type HudPills = {
  cache: HudSwitch
  cost: HudSwitch
  saved: HudSwitch
  models: HudSwitch
}

declare module 'claude-code' {
  interface PluginState {
    'token-usage-hub': {
      /** The card is open (false: the collapsed band). */
      expanded: HudSwitch
      /** The band is hidden for this session (/hud hide). */
      hidden: HudSwitch
      /** The bottom pills shown. */
      pills: HudPills
    }
  }
}
