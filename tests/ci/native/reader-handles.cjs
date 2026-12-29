"use strict";

// Caller restricts enumeration to the verified app PID and private desktop.
// The document can replace its caption while WebView2 finishes navigation.
module.exports = function readerHandles(windows, main, format) {
  return windows.filter((w) => w.cls === "Tauri Window" && format(w.h) !== format(main));
};
