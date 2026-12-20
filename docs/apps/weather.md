# Weather

Weather 1.0.0 shows the forecast as a road you travel along. It needs mvmOS 1.40.0 and signs in through Apps Hub, because the places you save belong to your Apps Hub profile.

Today is the part of the road closest to you and the next days stretch into the distance, with the data for each day written on the asphalt. Pick a day or an hour to change the light, clouds, wind and precipitation around you. Clicking the Sun or the Moon keeps it in view.

Places: search a built-in catalogue of more than 34,000 cities (Sofia by default) and save places to your profile. Villages and small places missing from the catalogue are found by a live search, and a place found this way is remembered. The last place you looked at is also the one the widget, the wallpaper and the Apps Hub tile use.

Forecast sources: MET Norway worldwide, DWD through Bright Sky, NWS in the United States and SMHI in Scandinavia. Each profile can choose a main and a supplementary source; the default is Automatic, which falls back to the next source when one has no data. The browser only talks to Weather's own API, which keeps a shared cache and limits the load on the providers.

Units: temperature, wind speed and pressure follow the shared units set in mvmOS Settings (Regional) or in an Apps Hub profile.

On the desktop: an installed Weather appears in the App Store widgets list under Apps and in Settings, Wallpaper as a live theme. The widget shows only the road, its header opens the app, and the wallpaper sits behind the icons and windows.

On Apps Hub: the Weather tile shows the current weather and temperature instead of the plain icon through the shared `get_live_icon` mechanism described in the developer guide.
