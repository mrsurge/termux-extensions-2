# TE2 xterm Vendor Assets

The browser core, stylesheet, FitAddon, and WebGL addon come from the
TE2 xterm fork (`https://github.com/mrsurge/xterm-te2`), branch
`te2-xterm-6.1-rebase`, source commit
`48cfadeaa7b8ee37c4be32cc11c17684d01bf9dc`.
The upstream baseline is `3cdbc77386af12e6812171cc3c525b569d076835`,
the source revision behind `@xterm/xterm@6.1.0-beta.285` and
`@xterm/addon-webgl@0.20.0-beta.284`.

Do not edit the minified browser bundles directly. Modify and validate the
fork using its `TE2_PATCH_GUIDE.md`, then copy the generated assets together.

The Code TE2 drawer, standalone Terminal, and File Explorer terminal use these
browser assets. The matching FitAddon measures the public `Terminal.dimensions`
API; the old 5.3-era FitAddon cannot measure this core. The PTY and headless
worker are unchanged by this browser upgrade.

Set `TE2` to the absolute path of this repository and run from the fork:

```sh
npm ci --ignore-scripts
npm run tsc
./node_modules/.bin/webpack --config webpack.config.js
(cd addons/addon-webgl && ../../node_modules/.bin/webpack)
(cd addons/addon-fit && ../../node_modules/.bin/webpack)
cp lib/xterm.js css/xterm.css "$TE2/app/static/vendor/xterm/"
cp addons/addon-webgl/lib/addon-webgl.js "$TE2/app/static/vendor/xterm/xterm-addon-webgl.js"
cp addons/addon-fit/lib/addon-fit.js "$TE2/app/static/vendor/xterm/addon-fit.js"
```

The patch trims the glyph atlas canvas font shorthand. On Electromux an
empty italic prefix otherwise leaves ordinary and bold glyphs rasterized
with the previous canvas font, even though the cell geometry is correct.
