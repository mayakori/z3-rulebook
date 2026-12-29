// Rust supplies a one-use request key. The page cannot supply an IPC method
// name, script, file path, arbitrary target or command to the native router.
export function installControl(handler) {
  if (!window.__RULEGRAPH_SESSION_ID__ || window.__RULEGRAPH_CONTROL__ !== 2) return;
  const call = window.__TAURI__.core.invoke;
  window.__rulegraphDispatch = async (token) => {
    const request = await call("control_take", { token });
    let payload;
    try {
      payload = { result: await handler(request) };
    } catch (err) {
      payload = { error: err.message || String(err) };
    }
    await call("control_reply", { token, payload });
  };
  void call("control_ready").catch(() => {});
}
