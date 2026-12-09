// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// The state contract of token-usage-hub: the values its band reads while drawing. `expanded` and
// `hidden` are per session and written only by a press of the band's toggle or by /hud; `tab` and
// `range` are per session and written only by a press of the card's own buttons; `pills`
// is written only by a press of the card's "Visible bars" switches or presets, or by /hud toggle and
// /hud preset, and is kept for the next sessions in the mod's own store as seven booleans.

/** One of the band's on/off switches. */
export type HudSwitch = boolean

/** The card's tab. */
export type HudTab = 'overview' | 'models' | 'bars'

/** The card's range: every day kept (26 weeks), the last 30 days, or the last 7. */
export type HudRange = 'all' | '30' | '7'

/** Which of the band's seven pills show (and the terminal row's matching parts). */
export type HudPills = {
  context: HudSwitch
  fiveHour: HudSwitch
  sevenDay: HudSwitch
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
      /** The card's tab. */
      tab: HudTab
      /** The card's range. */
      range: HudRange
      /** The pills shown. */
      pills: HudPills
    }
  }
}
