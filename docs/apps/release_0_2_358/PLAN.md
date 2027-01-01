# 0.2.358 deferred work

## Electromux npm CLI release packaging

- Make the published CLI support TE2-Termux release builds without local template
  overrides or post-build re-signing: launcher icon and label, explicit release
  signing, the Termux shared UID, and APK-owned ASAR refresh on update. Keep
  separately installed dev-shell apps untouched.
- Support a checksum-pinned runtime override for qualifying newer Electromux AARs.
- Verify the release package identity and signing certificate, bundled frontend
  seed and UI hints, and clean-install and in-place upgrade behavior.

## Terminal and profile carryover

Carry forward from the .357 scope cut; these are not .357 release gates.

- Portable project terminal definitions alongside run_profiles.json, combined
  project/global spawn pickers and scoped profile management across surfaces.
- Root command-palette shell execution, additional field codes and broader
  terminal focus/launch UX. Preserve prior % / %< requirements for that review.
- Terminal appearance, sizes/themes and wider profile integration. Retain
  Explorer's launch-here behavior; no implied shared PTY backend.
