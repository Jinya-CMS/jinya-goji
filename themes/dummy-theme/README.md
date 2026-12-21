# Dummy test theme

A diagnostic theme for the theme designer and frontend, not a production theme. It exposes content including profile email addresses, so use it only with isolated test data and never on a public site.

Run `just package` with Rust, the `wasm32-wasip2` target, `just`, and `zip` installed. Upload the resulting `theme.zip` in Design → Themes, or set `THEME_PATH` to the parent directory and run `just compile` for discovery. Activate the theme and compile its assets in the designer.

The designer offers string and boolean settings, one link of each supported type (file, gallery, menu, classic page, modern page, and blog category), and four editable SCSS variables. Saving variables recompiles the stylesheet; the defaults are in `styles/_variables.scss`. Link the sample menu to navigate its nested items, and create routes for the desired content types in that menu.

Every frontend handler displays a JSON array containing the requested object, its related sections/files where applicable, the six linked objects, and settings. Empty links are `null`. Requests with `Accept: application/json` receive the raw array instead of HTML. The script copies the displayed JSON using the clipboard API where available. `just test` runs the theme's Rust tests.

The current frontend discards the error handler's response body, so error JSON is not displayed. Its category data model also cannot resolve categories with a null description; provide a description for test categories.