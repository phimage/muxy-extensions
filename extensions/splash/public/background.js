const STATUSBAR_ID = "splash";

function relay(command, event) {
  muxy.events.subscribe(command, () => {
    try {
      muxy.events.emit(event, {});
    } catch (err) {
      console.warn("splash: relay failed", err?.message || err);
    }
  });
}

relay("command.splash-refresh", "extension.splash.refresh");
relay("command.splash-add-server", "extension.splash.addServer");

muxy.events.subscribe("extension.splash.status", (payload) => {
  const online = Number(payload?.online) || 0;
  const total = Number(payload?.total) || 0;
  try {
    muxy.statusbar.set({ id: STATUSBAR_ID, text: total > 0 ? `${online}/${total}` : "" });
    if (online > 0) muxy.statusbar.show(STATUSBAR_ID);
    else muxy.statusbar.hide(STATUSBAR_ID);
  } catch (err) {
    console.warn("splash: statusbar update failed", err?.message || err);
  }
});
