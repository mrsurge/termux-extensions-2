const feature = "WaylandWpColorManagerV1";

export function configureWaylandColor(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  cli: Pick<Electron.CommandLine, "getSwitchValue" | "appendSwitch">,
): void {
  if (platform !== "linux") return;
  const ozone = cli.getSwitchValue("ozone-platform");
  if (ozone && ozone !== "auto") {
    if (ozone !== "wayland") return;
  } else if (env.XDG_SESSION_TYPE !== "wayland" && (env.XDG_SESSION_TYPE || !env.WAYLAND_DISPLAY)) return;

  // Electron 43: detached and embedded editor surfaces can use different SDR transfer curves.
  const disabled = cli.getSwitchValue("disable-features");
  const mentionsFeature = (list: string) => list.split(",").some(
    entry => entry.trim().split(/[<:]/, 1)[0] === feature,
  );
  if (mentionsFeature(disabled) || mentionsFeature(cli.getSwitchValue("enable-features"))) return;
  cli.appendSwitch("disable-features", disabled ? disabled + "," + feature : feature);
}
