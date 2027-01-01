# Themes

Open the account menu at the bottom of the sidebar and choose **Preferences**. Garage saves the selected theme in your browser and current session. The built-in palettes are provided by [ThemeKit](https://github.com/containeroo/themekit).

To add or override palettes, set `GARAGE_WEBUI__THEME_DIRECTORY` or `--theme-directory` to a directory of YAML files. The filename becomes the theme name; names match built-in themes case-insensitively. The directory is read on startup, so restart the application after changes. Copy a bundled ThemeKit palette as a starting point. Invalid or incomplete themes prevent startup.
