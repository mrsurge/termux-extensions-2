export const DESKTOP_MODAL_WINDOW_POLICY = Object.freeze({
  modal: true,
  ...(process.platform === "android" && {
    presentationHints: { role: "dialog", animation: "rise-fade", android: { draggable: true } },
  }),
} as const);
