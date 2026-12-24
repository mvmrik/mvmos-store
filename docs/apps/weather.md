# Weather

Weather 1.2.0 shows the forecast as a road you travel along. It needs mvmOS 1.43.0 and signs in through Apps Hub, because the places you save belong to your Apps Hub profile.

Today is the part of the road closest to you and the next days stretch into the distance, with the data for each day written on the asphalt. Pick a day or an hour to change the light, clouds, wind and precipitation around you. Clicking the Sun or the Moon keeps it in view.

Click the day that is already open to see its detailed forecast over the app: an overview, charts by hour for temperature, wind and gusts, humidity and clouds, an hour-by-hour list, and the Sun and Moon with sunrise, sunset and the moon phase. Hold a press on the road to see every day together in the same window, with charts by day. While a wind, Sun and Moon or air reading is held, the other days on the road show the same reading, and visibility is part of the air reading.

The view moves on with the clock by itself, so the current hour follows the time without a new request. With Automatic as the place, the place of the device is found at every opening.

Places: search a built-in catalogue of more than 34,000 cities (Sofia by default) and save places to your profile. Villages and small places missing from the catalogue are found by a live search, and a place found this way is remembered. The last place you looked at is also the one the widget, the wallpaper and the Apps Hub tile use.

Forecast sources: MET Norway worldwide, DWD through Bright Sky, NWS in the United States and SMHI in Scandinavia. Each profile can choose a main and a supplementary source; the default is Automatic, which falls back to the next source when one has no data. The browser only talks to Weather's own API, which keeps a shared cache and limits the load on the providers.

Units: temperature, wind speed and pressure follow the shared units set in mvmOS Settings (Regional) or in an Apps Hub profile.

On the desktop: an installed Weather appears in the App Store widgets list under Apps and in Settings, Wallpaper as a live theme, and in Settings, Screensaver as a screensaver from an app. The widget shows only the road, its header opens the app, the wallpaper sits behind the icons and windows, and the screensaver fills the screen until any key or mouse movement.

On Apps Hub: the Weather tile shows the current weather and temperature instead of the plain icon through the shared `get_live_icon` mechanism described in the developer guide.
