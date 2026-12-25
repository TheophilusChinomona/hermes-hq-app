// macOS evaluates permissions for the app hosting the native call. Keep the
// service in Electron's main process. Only the JS thread resolves the promise.
#include <node_api.h>
#include <stdlib.h>
#include <string.h>

// The share sheet's list carries the Bots' faces. SharePicker.swift writes at most this much.
#define HQ_REQUEST_LIMIT 2000000

extern void HQMacRequest(const char *, void *, void (*)(void *, const char *));

static void receive(napi_env env, napi_value fn, void *context, void *data) {
  if (env) {
    napi_value value;
    napi_create_string_utf8(env, data ? (char *)data : "{}", NAPI_AUTO_LENGTH, &value);
    napi_resolve_deferred(env, (napi_deferred)context, value);
  }
  free(data);
}
static void finish(void *token, const char *text) {
  napi_threadsafe_function bridge = token;
  char *reply = strdup(text);
  if (napi_call_threadsafe_function(bridge, reply, napi_tsfn_nonblocking) != napi_ok)
    free(reply);
  napi_release_threadsafe_function(bridge, napi_tsfn_release);
}
static napi_value run(napi_env env, napi_callback_info info) {
  napi_value input, promise, label;
  napi_deferred deferred;
  napi_threadsafe_function bridge;
  size_t count = 1, length = 0;
  if (napi_get_cb_info(env, info, &count, &input, NULL, NULL) != napi_ok || count != 1 ||
      napi_get_value_string_utf8(env, input, NULL, 0, &length) != napi_ok ||
      length == 0 || length > HQ_REQUEST_LIMIT) {
    napi_throw_type_error(env, NULL, "Invalid Mac request.");
    return NULL;
  }
  char *bytes = malloc(length + 1);
  if (!bytes || napi_get_value_string_utf8(env, input, bytes, length + 1, NULL) != napi_ok ||
      napi_create_promise(env, &deferred, &promise) != napi_ok ||
      napi_create_string_utf8(env, "HQMacAccess", NAPI_AUTO_LENGTH, &label) != napi_ok ||
      napi_create_threadsafe_function(env, NULL, NULL, label, 0, 1, NULL, NULL,
                                      deferred, receive, &bridge) != napi_ok) {
    free(bytes);
    napi_throw_error(env, NULL, "Mac services unavailable.");
    return NULL;
  }
  HQMacRequest(bytes, bridge, finish);
  free(bytes);
  return promise;
}
static napi_value load(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "run", NAPI_AUTO_LENGTH, run, NULL, &function);
  napi_set_named_property(env, exports, "run", function);
  return exports;
}
NAPI_MODULE(HQMacAccess, load)
