export async function openPanelOnActiveTab(payload){
  const [tab] = await chrome.tabs.query({ active:true, currentWindow:true });
  chrome.tabs.sendMessage(tab.id, { type: "WATCHPARTY_OPEN_PANEL", payload });
}
