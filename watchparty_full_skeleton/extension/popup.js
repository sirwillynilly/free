import { openPanelOnActiveTab } from "./src/utils.js";

document.getElementById("open").addEventListener("click", async () => {
  const domain = document.getElementById("domain").value.trim();
  const room = document.getElementById("room").value.trim();
  const name = document.getElementById("name").value.trim();

  await chrome.storage.local.set({ domain, room, name });

  openPanelOnActiveTab({ domain, room, name });
});
