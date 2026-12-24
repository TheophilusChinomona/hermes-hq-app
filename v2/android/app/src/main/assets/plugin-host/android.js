/* Adapter for HQ's bundled plugin SDK. Only the native app holds the gateway
 * address, access and selected profile. The page never receives an auth header. */
(() => {
  const channel = window.hqDashboard;
  const replies = new Map();
  let sequence = 0;
  channel.onmessage = ({data}) => {
    const {id, response} = JSON.parse(data);
    const resolve = replies.get(id);
    if (!resolve) return;
    replies.delete(id);
    resolve(response);
  };

  function send(message) {
    if (replies.size >= 8) return Promise.reject(new Error("Wait for this page to finish loading."));
    const id = ++sequence;
    const data = JSON.stringify({id, message});
    if (data.length > 65536) return Promise.reject(new Error("This request is too large."));
    return new Promise((resolve, reject) => {
      replies.set(id, resolve);
      try {
        channel.postMessage(data);
      } catch {
        replies.delete(id);
        reject(new Error("This page is closed."));
      }
    });
  }

  const note = ({kind, state}) => {
    if (kind === "state") channel.postMessage(JSON.stringify({state}));
  };
  window.webkit = {messageHandlers: {hq: {postMessage: send}, hqNote: {postMessage: note}}};
})();
