# simrail-cabview

**Your SimRail cab displays, on a tablet next to you.**

simrail-cabview takes the in-cab screens of SimRail (cab screens, the ETCS DMI,
radios) off your monitor and onto a second device: a tablet in a stand, a
spare laptop, a touchscreen in your home cockpit. It doesn't imitate them. It
runs **the game's own screens** in your browser, so what you see on the
tablet is what the cab shows.

- **Real screens, not replicas.** The screens from your own SimRail install
  draw every dial, page and DMI symbol.
- **Live mirror.** Follows the running game and shows the screens in any
  browser on your network. It opens on the train you're driving and switches
  by itself when you change trains.
- **Touch-friendly.** Pick the screens you want and swipe between them, or
  show several at once; tap the DMI like you would in the cab.
- **ETCS sandbox.** Drive the real ETCS onboard unit and DMI with no game
  running, from start of mission up to Level 2 / Full Supervision, to learn
  or practise.
- **Your game stays as it is.** Screens load from your own install, and no
  game files are changed.

> [!WARNING]
> Early and experimental. The live mirror works in the game for the trains in
> [Status](#status). Tapping the screens to act in the game is limited to the
> Impuls 2 and the ETCS DMI.

## How it works

```mermaid
flowchart LR
    game["🚆 SimRail"] --> cabview["🖥️ simrail-cabview"] --> tablet["📱 Tablet"]
```

Each cab screen in SimRail is a small program that the train feeds with data.
simrail-cabview passes that same data to a second copy of the screen in your
browser, and lets it draw.

## Install

Windows with SimRail from Steam; nothing else to install.

1. Download the Windows zip from the
   [latest release](https://github.com/thor/simrail-cabview/releases) and
   unzip it.
2. Double-click `simrail-cabview.exe`. A small window finds SimRail and shows
   the address to open, with a live log, Start/Stop and two settings:
   - **LAN**: open the screens on tablets and other devices on your network.
   - **Inject**: taps on the ETCS DMI and Impuls 2 screens act in the game
     (experimental).
3. Start SimRail and load a cab.
4. For a tablet: tick LAN and open the address the window shows.

> [!TIP]
> Started simrail-cabview after loading a cab? The window asks you to reload
> it: leave the train and get back in.

> [!CAUTION]
> LAN has no password. Use it only on a network you trust.

To uninstall, delete the folder. The download includes a readme with more
options.

## Status

The view follows the train you're in. Taps and long presses act in the game
on the ETCS DMI and the Impuls 2 main display (Inject setting,
experimental). The ETCS sandbox runs without the game, up to Level 2 / Full
Supervision.

| Train | Screens | Works in the game |
|---|---|---|
| Impuls 2 | Main display, ETCS DMI, radio | ✅ |
| E186 | Main display, speedometer, radio, ETCS DMI | ✅ |
| Dragon2 | Main display, TDD, ETCS DMI | ✅ |
| Pendolino ED250 | Two displays, radio, ETCS DMI | ✅ |
| EN76 | Status display, speedometer | ✅ |
| EN96 | Status display, speedometer | 🚧 untested |
| ČD 163 | LCD, radio | 🚧 untested |

> [!NOTE]
> These trains have no screens to mirror: EN57 / EN71, 4E (EU07 / EP07 /
> EP08), ET22, Ty2.

## Related projects

- [SimRail-MQTT](https://github.com/ValeriyRadchenko/SimRail-MQTT): custom
  train controllers (Arduino, joysticks, gamepads) over SimRail's MQTT
  interface.
- [simrail-streamdeck](https://github.com/sohowaty/simrail-streamdeck): Stream
  Deck plugin for SimRail's built-in MQTT interface.

## Contributing

Want to help? Start with the [contributor guide](docs/contributing.md).
