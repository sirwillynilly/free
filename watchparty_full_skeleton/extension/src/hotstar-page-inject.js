// hotstar-page-inject.js
// Injects the compiled bridge (hotstar-bridge.js) into the page context so it can access site JS objects.
(function(){
  try {
    const script = document.createElement('script');
    // The bridge file should be present in the extension's dist folder and declared as web_accessible_resource.
    script.src = chrome.runtime.getURL('dist/hotstar-bridge.js');
    script.type = 'text/javascript';
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  } catch (e) {
    console.warn('hotstar-page-inject error', e);
  }
})();
